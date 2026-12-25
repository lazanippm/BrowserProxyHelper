/**
 * QuickRuleService stores site rules by registrable domain in the overlay, ahead of other rules (ARCHITECTURE §7).
 * The popup, context menu and keyboard shortcuts share these operations.
 */
import { hostOf, registrableDomain, type SiteRule } from '@proxyhelper/core';
import type { Store } from '../storage/store.ts';
import type { Engine } from './engine.ts';

export async function setSiteRule(
  store: Store,
  engine: Engine,
  domain: string,
  action: SiteRule['action'] | null,
): Promise<void> {
  const normalized = registrableDomain(domain);
  await store.updateOverlay((overlay) => {
    const rules: SiteRule[] = (overlay.siteRules ?? []).filter((r) => r.domain !== normalized);
    if (action) rules.unshift({ domain: normalized, action });
    return { ...overlay, siteRules: rules };
  });
  await engine.request('site-rule');
}

/** Clear the current action if it matches, otherwise set the requested action. */
export async function toggleSiteRule(
  store: Store,
  engine: Engine,
  url: string,
  action: SiteRule['action'],
): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return;
  const domain = registrableDomain(hostOf(url));
  const current = (await store.getOverlay()).siteRules?.find((r) => r.domain === domain)?.action;
  await setSiteRule(store, engine, domain, current === action ? null : action);
}
