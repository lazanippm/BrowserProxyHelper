/**
 * QuickRuleService stores site rules by registrable domain, ahead of other rules (ARCHITECTURE §7).
 * The popup, context menu and keyboard shortcuts share these operations.
 */
import { hostOf, registrableDomain, type SiteRule } from '@proxyhelper/core';
import type { Store } from '../storage/store.ts';
import type { Engine } from './engine.ts';

/** A site has one rule. Setting a temporary rule replaces a permanent one and the other way around. */
export async function setSiteRule(
  store: Store,
  engine: Engine,
  domain: string,
  action: SiteRule['action'] | null,
  temporary = false,
): Promise<void> {
  await store.setSiteRule(registrableDomain(domain), action, temporary);
  await engine.request('site-rule');
}

/**
 * Clear the current action if it matches, otherwise set the requested action. A changed rule lasts as long as
 * before. A new one made in a private window ends with the browser session.
 */
export async function toggleSiteRule(
  store: Store,
  engine: Engine,
  { url, incognito }: { url: string; incognito: boolean },
  action: SiteRule['action'],
): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return;
  const domain = registrableDomain(hostOf(url));
  const current = (await store.getSiteRules()).find((r) => r.domain === domain);
  await setSiteRule(
    store,
    engine,
    domain,
    current?.action === action ? null : action,
    current?.temporary ?? incognito,
  );
}
