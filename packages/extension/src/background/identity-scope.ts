/**
 * Decide which sites see the exit identity and which keep their real values (ADR-011).
 *
 * Sites that connect directly keep the real values, which match their real address. Sites behind the proxy must never
 * see them. Rules can overlap, change with the mode or point to a group that connects directly, so ask the router
 * where each listed domain goes instead of reading rule targets.
 */
import { explainUrl } from '@proxyhelper/core';
import type { IdentityScope } from '../platform/ports.ts';
import { siteHost } from '../sites.ts';
import type { EngineState } from './engine.ts';

/** Maximum number of direct domains. Every page load checks the whole list. */
const MAX_DIRECT = 2000;

export interface IdentityScopePlan extends IdentityScope {
  /** Direct domains above the limit. They see the exit identity. */
  omitted: number;
}

/** Check whether a site sees the exit identity. The closest listed domain decides. */
export function seesIdentity(
  { excluded, kept, exactExcluded, exactKept }: IdentityScope,
  host: string,
): boolean {
  if (exactExcluded.includes(host)) return false;
  if (exactKept.includes(host)) return true;
  for (let name = host; ; name = name.slice(name.indexOf('.') + 1)) {
    if (excluded.includes(name)) return false;
    if (kept.includes(name) || !name.includes('.')) return true;
  }
}

type Route = 'direct' | 'proxied' | 'blocked';

/** List the domains named in rules and the bypass list, with the route their pages take now. */
function listedRoutes(state: EngineState) {
  const { table, meta } = state.compiled;
  const routes = new Map<string, { host: Route; children?: Route }>();
  // Only a fixed identity applies without a proxy, and it covers every site.
  if (!state.settings.enabled || table.mode === 'direct') return routes;

  const routeOf = (host: string): Route => {
    const { pac, via } = explainUrl(table, meta, `https://${host}/`);
    if (pac === 'DIRECT') return 'direct';
    return via.at(-1)?.startsWith('REJECT') ? 'blocked' : 'proxied';
  };
  const suffixes = new Set<string>();
  const add = (host: string | null, withSubdomains: boolean) => {
    if (!host) return;
    if (!routes.has(host)) routes.set(host, { host: routeOf(host) });
    if (withSubdomains) suffixes.add(host);
  };

  for (const host of Object.keys(table.bypass.exact)) add(siteHost(host), false);
  for (const host of Object.keys(table.bypass.suffix)) add(siteHost(host), true);
  if (table.mode === 'rule') {
    for (const rule of meta.rules) {
      if (rule.skip) continue;
      const [type, value] = rule.raw.split(',');
      if (!value) continue;
      if (type === 'DOMAIN' || type === 'DOMAIN-SUFFIX') {
        add(siteHost(value), type === 'DOMAIN-SUFFIX');
      } else if (type === 'IP-CIDR' && value.endsWith('/32')) {
        // A single address, such as a site rule for one. Match patterns cannot express wider networks.
        add(siteHost(value.slice(0, -3)), false);
      }
    }
  }
  // A named child may have its own exception. Never let it speak for the entire suffix.
  for (const host of suffixes) {
    let sample = `subdomain.${host}`;
    for (let n = 1; routes.has(sample); n++) sample = `subdomain${n}.${host}`;
    routes.get(host)!.children = routeOf(sample);
  }
  return routes;
}

/**
 * `siteHost` drops names that browsers reject. One of them would void the whole script registration
 * and expose the real time zone and language to every site.
 */
export function identityScope(state: EngineState): IdentityScopePlan {
  const excluded: string[] = [];
  const kept: string[] = [];
  const exactExcluded: string[] = [];
  const exactKept: string[] = [];
  let omitted = 0;

  const decided = new Map<string, 'user' | 'direct' | 'kept'>();
  /** Return the decision for the closest listed parent, or for the domain itself. */
  const decisionFor = (host: string) => {
    for (let name = host; ; name = name.slice(name.indexOf('.') + 1)) {
      const decision = decided.get(name);
      if (decision || !name.includes('.')) return decision;
    }
  };

  for (const site of state.settings.identity.exclude) {
    const host = siteHost(site);
    if (!host || decided.has(host)) continue;
    decided.set(host, 'user');
    excluded.push(host);
  }

  // Start with the broadest domains so that each one meets the decision for its parents.
  const depth = (host: string) => host.split('.').length;
  const listed = [...listedRoutes(state)].sort(([a], [b]) => depth(a) - depth(b));
  for (const [host, route] of listed) {
    const parent = decisionFor(host);
    if (parent === 'user') continue;
    let direct = parent === 'direct';
    if (route.children === 'direct' && !parent) {
      if (excluded.length + exactExcluded.length >= MAX_DIRECT) {
        omitted++;
        continue;
      }
      decided.set(host, 'direct');
      excluded.push(host);
      direct = true;
    } else if (route.children === 'proxied' && direct) {
      decided.set(host, 'kept');
      kept.push(host);
      direct = false;
    }
    // Keep single-host overrides out of the parent map so descendants cannot inherit them.
    if (route.host === 'direct' && !direct) {
      if (excluded.length + exactExcluded.length >= MAX_DIRECT) omitted++;
      else exactExcluded.push(host);
    } else if (route.host === 'proxied' && direct) {
      exactKept.push(host);
    }
  }
  return { excluded, kept, exactExcluded, exactKept, omitted };
}
