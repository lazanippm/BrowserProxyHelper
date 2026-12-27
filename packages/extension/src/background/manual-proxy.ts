import {
  checkManualProxy,
  isRuleComment,
  parseRuleLine,
  replaceRuleTarget,
  type ProxyBase,
} from '@proxyhelper/core';
import { msg } from '../i18n/messages.ts';
import type { ManualNames, Overlay } from '../storage/schema.ts';
import { reconcileManualNames, Store, type ProxyRenames } from '../storage/store.ts';
import { namesOfManual, type Engine } from './engine.ts';

/** A single overlay is shared across profiles, but each profile resolves collisions separately. */
export async function editManualProxy(
  store: Store,
  engine: Engine,
  replaces: string,
  input: ProxyBase,
) {
  return store.editManual(async (current, previous) => {
    const proxies = [...(current.proxies ?? [])];
    const index = proxies.findIndex((proxy) => proxy.name === replaces);
    if (index < 0) throw new Error(msg('proxy.staleEdit'));
    const checked = checkManualProxy(
      input,
      proxies.filter((_, i) => i !== index),
    );
    if (!checked.ok) throw new Error(checked.reason);
    proxies[index] = checked.proxy;
    let overlay: Overlay = { ...current, proxies };
    const renames: ProxyRenames = new Map();
    const names: ManualNames = {};
    const targets = new Map<string, string>();
    const conflict = (name: string) => new Error(msg('proxy.ruleConflict', { name }));
    const rename = checked.proxy.name !== replaces;

    // Compare the same overlay slots before and after the edit. Other aliases may also shift.
    for (const profile of [null, ...(await store.listProfiles())]) {
      const before = (await engine.inspect(profile, current)).effective;
      const after = rename ? (await engine.inspect(profile, overlay)).effective : before;
      const changes = new Map<string, string>();
      before.manualNames.forEach((from, i) => {
        const to = after.manualNames[i]!;
        if (i === index || from !== to) changes.set(from, to);
      });
      const key = Store.profileKey(profile?.id ?? null);
      const pending = reconcileManualNames(overlay, key, previous[key], namesOfManual(before));
      overlay = pending.overlay;
      if (rename && Object.values(overlay.manualRuleBindings?.[key] ?? {}).includes(replaces))
        throw conflict(replaces);
      // Selections can still refer to names from the last time this profile was active.
      const selections = new Map(changes);
      for (const [old, resolved] of pending.renamed)
        selections.set(old, changes.get(resolved) ?? resolved);
      renames.set(key, selections);
      names[key] = namesOfManual(after);
      if (!rename) continue;

      // A profile may reference a manual node in a secondary group. If that member
      // disappears, the group could fall back to DIRECT despite a migrated selection.
      for (const [group, { members }] of before.groups) {
        const next = after.groups.get(group);
        for (const member of members) {
          const to = changes.get(member);
          if (to && to !== member && !next?.members.includes(to)) {
            throw new Error(msg('proxy.groupConflict', { name: member, group }));
          }
        }
      }

      for (const { origin, rule } of before.rules) {
        if (!rule || origin === 'site') continue;
        const from = rule.target;
        const to = changes.get(from) ?? from;
        if (origin === 'config') {
          // Subscription rules are read-only. Never silently break a reference to a manual node.
          if (from !== to) throw conflict(from);
          continue;
        }
        if (!before.proxies.has(from) && !before.groups.has(from)) continue;
        // All profiles that used this target must agree on a single replacement.
        if ((targets.has(from) && targets.get(from) !== to) || /[,\r\n]/.test(to))
          throw conflict(from);
        targets.set(from, to);
      }
    }
    if (rename && current.rules) {
      overlay.rules = current.rules.map((line) => {
        if (isRuleComment(line)) return line;
        const parsed = parseRuleLine(line);
        if (!parsed.ok) return line;
        const { target } = parsed.rule;
        const to = targets.get(target);
        if (!to || target === to) return line;
        const updated = replaceRuleTarget(line, parsed.rule, to);
        const check = parseRuleLine(updated);
        if (!check.ok || check.rule.target !== to) throw conflict(target);
        return updated;
      });
    }
    return { overlay, renames, names };
  });
}
