/**
 * Parse domain, ipcidr and classical rule providers in YAML or plain text.
 * Binary mrs files are currently unsupported (COMPAT §3.7).
 */
import { coreMessage } from '../i18n/messages.ts';
import { DiagnosticBag, type Result } from '../diagnostics.ts';
import { asString, stripBom } from '../util/text.ts';
import { isPlainObject, parseYaml } from './yaml.ts';

export type RuleSetBehavior = 'domain' | 'ipcidr' | 'classical';

export interface RuleSetContent {
  behavior: RuleSetBehavior;
  /** Entries with comments and blank lines removed. */
  entries: string[];
}

export function normalizeBehavior(value: unknown): RuleSetBehavior | null {
  const behavior = asString(value).toLowerCase();
  return behavior === 'domain' || behavior === 'ipcidr' || behavior === 'classical'
    ? behavior
    : null;
}

/** Default to YAML as in mihomo, except for .list and .txt URLs, which imply plain text. */
export function inferFormat(format: unknown, url?: string): 'yaml' | 'text' | 'mrs' {
  const value = asString(format).toLowerCase();
  if (value === 'yaml' || value === 'text' || value === 'mrs') return value;
  if (url && /\.(list|txt)(\?|$)/i.test(url)) return 'text';
  if (url && /\.mrs(\?|$)/i.test(url)) return 'mrs';
  return 'yaml';
}

function cleanEntry(entry: string): string {
  return entry.trim().replace(/^['"]|['"]$/g, '');
}

export function parseRuleSetText(
  text: string,
  behavior: RuleSetBehavior,
  format: 'yaml' | 'text' | 'mrs',
): Result<RuleSetContent> {
  const bag = new DiagnosticBag();
  const empty: RuleSetContent = { behavior, entries: [] };
  if (format === 'mrs') {
    bag.error(
      'rule-set.mrs-unsupported',
      coreMessage('The mrs rule set format is unsupported. Use YAML or plain text.'),
    );
    return { value: empty, diagnostics: bag.items };
  }
  if (format === 'text') {
    const entries = text
      .split(/\r?\n/)
      .map((line) => stripBom(line).trim())
      .filter((line) => line && !line.startsWith('#') && !line.startsWith('//'))
      .map(cleanEntry);
    return { value: { behavior, entries }, diagnostics: bag.items };
  }
  const yaml = parseYaml(text);
  bag.merge(yaml.diagnostics);
  if (!isPlainObject(yaml.value) || !Array.isArray(yaml.value.payload)) {
    if (!bag.hasErrors)
      bag.error('rule-set.no-payload', coreMessage('The YAML rule set is missing a payload array'));
    return { value: empty, diagnostics: bag.items };
  }
  return { value: fromPayload(yaml.value.payload, behavior), diagnostics: bag.items };
}

/** Extract entries from an inline rule set or YAML payload. */
export function fromPayload(payload: unknown[], behavior: RuleSetBehavior): RuleSetContent {
  return {
    behavior,
    entries: payload
      .map((item) => cleanEntry(asString(item)))
      .filter((item) => item && !item.startsWith('#')),
  };
}
