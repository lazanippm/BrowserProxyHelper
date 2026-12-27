/**
 * Latency tests and automatic selection (ARCHITECTURE §5.6, ADR-006, ADR-018).
 * The active PAC routes each probe by token. Cache results in session storage and update
 * url-test selections using tolerance. Space automatic updates at least 60 seconds apart.
 */
import {
  expectedStatus,
  pickUrlTest,
  probeUrl,
  testUrlFor,
  type EffectiveConfig,
  type HealthRecord,
} from '@proxyhelper/core';
import type { PlatformPorts } from '../platform/ports.ts';
import type { Store } from '../storage/store.ts';
import type { Engine, EngineState } from './engine.ts';
import type { ProxyAuthTracker } from './proxy-auth.ts';
import { proxyKey } from './diagnose.ts';
import { msg } from '../i18n/messages.ts';

const CONCURRENCY = 8;
const AUTO_APPLY_MIN_INTERVAL = 60_000;
const TESTING_TYPES = new Set(['url-test', 'fallback', 'load-balance']);

export class HealthService {
  private lastAutoApply = 0;

  constructor(
    private readonly ports: PlatformPorts,
    private readonly store: Store,
    private readonly engine: Engine,
    private readonly authTracker?: ProxyAuthTracker,
  ) {}

  /** Never attribute another account's response to this node, including a cached Chromium login. */
  private canProbe(state: EngineState, name: string): boolean {
    if (!state.compiled.meta.probeTokens[name]) return false;
    if (this.ports.platform !== 'chromium' || !this.authTracker) return true;
    const proxy = state.effective.proxies.get(name);
    if (!proxy || proxy.kind === 'SOCKS5') return true;
    const key = proxyKey(String(proxy.proxy.server), Number(proxy.proxy.port));
    return !this.authTracker.keepsOtherLogin(key, state.credentials.get(key));
  }

  /** List testable nodes in a group (the primary group by default), including nested groups. */
  private proxiesOf(effective: EffectiveConfig, group: string, seen = new Set<string>()): string[] {
    if (seen.has(group)) return [];
    seen.add(group);
    const out: string[] = [];
    for (const member of effective.groups.get(group)?.members ?? []) {
      const proxy = effective.proxies.get(member);
      if (proxy) {
        if (proxy.usable && proxy.kind !== 'DIRECT' && !out.includes(member)) out.push(member);
      } else if (effective.groups.has(member)) {
        for (const name of this.proxiesOf(effective, member, seen))
          if (!out.includes(name)) out.push(name);
      }
    }
    return out;
  }

  private async testProxies(
    state: EngineState,
    names: string[],
    groupName: string,
  ): Promise<Record<string, HealthRecord>> {
    const group = state.effective.groups.get(groupName);
    const testUrl = testUrlFor(
      group?.testUrl ?? 'http://www.gstatic.com/generate_204',
      this.ports.platform,
    );
    const timeout = group?.timeout ?? 5000;
    const expected = expectedStatus(testUrl, group?.expectedStatus);
    const queue = names.filter((n) => this.canProbe(state, n));
    const results: Record<string, HealthRecord> = {};
    const worker = async () => {
      for (let name = queue.shift(); name; name = queue.shift()) {
        if ((await this.engine.state()) !== state) return;
        const token = state.compiled.meta.probeTokens[name]!;
        const result = await this.ports.http.probe(
          probeUrl(testUrl, token, `${this.ports.now()}${Math.random()}`),
          timeout,
        );
        // The user may have changed exits or profiles while the request was running.
        if ((await this.engine.state()) !== state || !this.canProbe(state, name)) continue;
        const alive = result.ok && result.status !== undefined && expected(result.status);
        const failure = alive ? undefined : result.timedOut ? 'timeout' : result.status;
        results[name] = {
          delay: alive ? Math.round(result.ms) : null,
          alive,
          testedAt: this.ports.now(),
          ...(failure === undefined ? {} : { failure }),
        };
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    return results;
  }

  /** Update url-test selections from the latest health records and report whether any changed. */
  private async updateUrlTestSelections(
    state: EngineState,
    health: Record<string, HealthRecord>,
  ): Promise<boolean> {
    let changed = false;
    for (const group of state.effective.groups.values()) {
      if (group.type !== 'url-test') continue;
      const status = state.compiled.meta.groups[group.name];
      const members = status?.order ?? [];
      if (!members.length) continue;
      const current = status?.now ?? undefined;
      const next = pickUrlTest(members, health, current, group.tolerance);
      if (next && next !== current) {
        await this.store.setSelection(state.profileKey, group.name, next);
        changed = true;
      }
    }
    return changed;
  }

  /** Test a group, or one proxy with the settings of that group, and apply the results immediately. */
  async testGroup(groupName?: string, proxyName?: string): Promise<void> {
    const state = await this.engine.state();
    if (!state.settings.enabled) throw new Error(msg('health.disabled'));
    // The probes would take another route and report a latency that says nothing about the proxy.
    if (state.applyError) throw new Error(msg('health.inactive', { reason: state.applyError }));
    const group = groupName ?? state.effective.settings.primaryGroup ?? 'GLOBAL';
    if (proxyName !== undefined && !this.canProbe(state, proxyName)) {
      const proxy = state.effective.proxies.get(proxyName);
      if (proxy?.usable && proxy.kind !== 'DIRECT') {
        throw new Error(msg('health.loginUnavailable', { proxy: proxyName }));
      }
    }
    const names = proxyName === undefined ? this.proxiesOf(state.effective, group) : [proxyName];
    const results = await this.testProxies(state, names, group);
    if ((await this.engine.state()) !== state) return;
    await this.store.mergeHealth(state.profileKey, results);
    const health = await this.store.getHealth(state.profileKey);
    await this.updateUrlTestSelections(state, health);
    await this.engine.request('health-manual');
  }

  /** Test only groups that need periodic checks and rate-limit routing updates. */
  async autoTest(): Promise<void> {
    const state = await this.engine.state();
    if (!state.settings.enabled || !state.settings.autoTest || state.applyError) return;
    const now = this.ports.now();
    const names = new Set<string>();
    let groupForUrl = 'GLOBAL';
    for (const group of state.effective.groups.values()) {
      if (!TESTING_TYPES.has(group.type) || group.interval <= 0) continue;
      const health = await this.store.getHealth(state.profileKey);
      const members = this.proxiesOf(state.effective, group.name).filter((name) =>
        this.canProbe(state, name),
      );
      const stale = members.some(
        (m) => !health[m] || now - health[m].testedAt > group.interval * 1000,
      );
      if (!stale) continue;
      groupForUrl = group.name;
      members.forEach((m) => names.add(m));
    }
    if (!names.size) return;
    const before = await this.store.getHealth(state.profileKey);
    const results = await this.testProxies(state, [...names], groupForUrl);
    if ((await this.engine.state()) !== state) return;
    await this.store.mergeHealth(state.profileKey, results);
    // Health changes affect failover order in fallback and url-test groups.
    const flipped = Object.entries(results).some(([name, r]) => before[name]?.alive !== r.alive);
    const selectionChanged = await this.updateUrlTestSelections(
      state,
      await this.store.getHealth(state.profileKey),
    );
    const changed = flipped || selectionChanged;
    if (changed && now - this.lastAutoApply >= AUTO_APPLY_MIN_INTERVAL) {
      this.lastAutoApply = now;
      await this.engine.request('health-auto');
    }
  }
}
