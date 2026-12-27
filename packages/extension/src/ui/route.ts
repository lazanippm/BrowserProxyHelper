/** Describe a route in plain language. The popup, rule tester and request log share this wording. */
import { parseRuleLine } from '@proxyhelper/core';
import type { RouteView, StatusView } from '../messaging/contract.ts';
import { t, type MessageKey } from './i18n.ts';

export type RouteLike = Pick<RouteView, 'kind' | 'rule' | 'via' | 'pac'> &
  Partial<Pick<RouteView, 'origin'>>;

const MATCHES: Record<string, MessageKey> = {
  DOMAIN: 'match.domain',
  'DOMAIN-SUFFIX': 'match.suffix',
  'DOMAIN-KEYWORD': 'match.keyword',
  GEOSITE: 'match.geosite',
  'RULE-SET': 'match.ruleSet',
  GEOIP: 'match.geoip',
  'IP-CIDR': 'match.ip',
  MATCH: 'match.rest',
};

/** Say which sites a rule covers. Fall back to the rule text for less common types. */
export function ruleMatch(raw: string): string {
  const parsed = parseRuleLine(raw);
  const key = parsed.ok ? MATCHES[parsed.rule.type] : undefined;
  return parsed.ok && key ? t(key, { value: parsed.rule.payload }) : raw;
}

/** Explain why the route was chosen. */
export function routeReason(route: RouteLike): string {
  switch (route.kind) {
    case 'probe':
      return t('route.probe');
    case 'private':
      return t('route.private');
    case 'unrouted':
      return t('route.unroutedReason');
    case 'bypass':
      return t('site.bypass');
    case 'direct-mode':
      return t('site.directMode');
    case 'global-mode':
      return t('site.global');
    case 'rule': {
      const match = ruleMatch(route.rule ?? '');
      if (route.origin === 'site') return t('route.siteRule', { match });
      if (route.origin === 'overlay') return t('route.customRule', { match });
      return t('route.rule', { match });
    }
    default:
      return t('site.noRule');
  }
}

/** Name the exit, or say that the connection is direct or blocked. Use localized group labels. */
export function routeExit(route: RouteLike, status?: StatusView | null): string {
  if (route.kind === 'unrouted') return t('route.unrouted');
  const label = (name: string) => status?.groups.find((g) => g.name === name)?.label ?? name;
  const via = route.via.map(label).join(' → ');
  const end = route.via.at(-1) ?? (route.pac === 'DIRECT' ? 'DIRECT' : '');
  const viaGroups = route.via.length > 1;
  if (end === 'DIRECT') return viaGroups ? t('route.directVia', { via }) : t('route.direct');
  if (/^REJECT/.test(end)) return viaGroups ? t('route.blockedVia', { via }) : t('route.blocked');
  return via ? t('route.via', { via }) : route.pac;
}

/** Say which exit the browser used instead of the one on the route. */
export function otherExitText(exit: string): string {
  return exit === 'DIRECT' ? t('route.otherDirect') : t('route.otherProxy', { exit });
}
