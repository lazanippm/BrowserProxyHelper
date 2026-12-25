/**
 * Trace a URL through the matching rule, group and proxy to the PAC result (ARCHITECTURE §1, principle 8).
 * The trace uses the same runtime as the PAC script. DNS-dependent rules can produce different results.
 */
import { createRuntime, type RoutingTable } from '../runtime/index.ts';
import { parseUri } from '../util/uri.ts';
import type { CompileMeta } from './index.ts';

const runtime = createRuntime();

export type ExplainKind = 'probe' | 'bypass' | 'direct-mode' | 'global-mode' | 'rule' | 'no-match';

export interface Explanation {
  url: string;
  host: string;
  kind: ExplainKind;
  ruleIndex: number | null;
  rule: string | null;
  origin: 'site' | 'overlay' | 'config' | null;
  /** Group or proxy selected by the rule or by global mode. */
  target: string | null;
  /** Names in order from the outer group through subgroups to the proxy. */
  via: string[];
  /** PAC result returned to the browser. */
  pac: string;
}

export function hostOf(url: string): string {
  return parseUri(url)?.host.toLowerCase() ?? '';
}

export function explainUrl(table: RoutingTable, meta: CompileMeta, url: string): Explanation {
  const host = hostOf(url);
  const pac = runtime.route(table, url, host);
  const base: Explanation = {
    url,
    host,
    kind: 'no-match',
    ruleIndex: null,
    rule: null,
    origin: null,
    target: null,
    via: [],
    pac,
  };
  if (/^http:\/\//i.test(url) && url.includes('__ph_probe=')) return { ...base, kind: 'probe' };
  if (runtime.isBypassed(table, host)) return { ...base, kind: 'bypass' };
  if (table.mode === 'direct') return { ...base, kind: 'direct-mode' };
  if (table.mode === 'global') {
    return { ...base, kind: 'global-mode', target: 'GLOBAL', via: meta.globalVia };
  }
  const index = runtime.matchRule(table, url, host);
  if (index < 0) return { ...base, target: 'DIRECT', via: ['DIRECT'] };
  const rule = meta.rules[index];
  const target = rule?.target ?? null;
  return {
    ...base,
    kind: 'rule',
    ruleIndex: index,
    rule: rule?.raw ?? null,
    origin: rule?.origin ?? null,
    target,
    via: target ? (meta.via[target] ?? [target]) : [],
  };
}
