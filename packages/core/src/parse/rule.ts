/**
 * Parse mihomo rules in TYPE,PAYLOAD,TARGET[,params…] or MATCH,TARGET form.
 * Logical rules such as AND,((DOMAIN,a.com),(NETWORK,UDP)),DIRECT can be nested.
 * Classical rule sets reuse the condition parser without a target.
 */

import { coreMessage } from '../i18n/messages.ts';

/** A match condition is a rule without its target. */
export interface RuleCondition {
  type: string;
  payload: string;
  noResolve: boolean;
  /** The src parameter selects the source IP, which browsers do not expose. */
  src: boolean;
  /** Child conditions of a logical rule. */
  children?: RuleCondition[];
}

export interface ParsedRule extends RuleCondition {
  raw: string;
  target: string;
}

export const LOGIC_TYPES = new Set(['AND', 'OR', 'NOT']);

/** Regular expressions may contain commas. In mihomo these rules take no parameters and end with the target. */
const REGEX_TYPES = new Set(['DOMAIN-REGEX', 'PROCESS-NAME-REGEX', 'PROCESS-PATH-REGEX']);

/** Keep conditions, parameters and whitespace intact when a manual rule target changes. */
export function replaceRuleTarget(raw: string, rule: ParsedRule, target: string): string {
  const first = raw.indexOf(',');
  const payloadEnd = LOGIC_TYPES.has(rule.type) ? matchParen(raw, first + 1) : first;
  const comma =
    rule.type === 'MATCH'
      ? first
      : REGEX_TYPES.has(rule.type)
        ? raw.lastIndexOf(',')
        : raw.indexOf(',', payloadEnd + 1);
  const begin = raw.indexOf(rule.target, comma + 1);
  if (comma < 0 || begin < 0) return raw;
  return raw.slice(0, begin) + target + raw.slice(begin + rule.target.length);
}

const ALIASES: Record<string, string> = {
  FINAL: 'MATCH',
  'IP-CIDR6': 'IP-CIDR',
  'DOMAIN-SET': 'RULE-SET',
};

function normalizeType(type: string): string {
  const upper = type.trim().toUpperCase();
  return ALIASES[upper] ?? upper;
}

/** Find the closing parenthesis matching the opening one at index, or return -1. */
function matchParen(text: string, index: number): number {
  let depth = 0;
  for (let i = index; i < text.length; i++) {
    const char = text[i];
    if (char === '(') depth++;
    else if (char === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Split (A),(B) into A and B at the outermost level only. */
function splitGroups(text: string): string[] | null {
  const groups: string[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === ',' || text[i] === ' ') {
      i++;
      continue;
    }
    if (text[i] !== '(') return null;
    const end = matchParen(text, i);
    if (end < 0) return null;
    groups.push(text.slice(i + 1, end));
    i = end + 1;
  }
  return groups;
}

function applyParams(condition: RuleCondition, params: string[]): void {
  for (const param of params) {
    const p = param.trim().toLowerCase();
    if (p === 'no-resolve') condition.noResolve = true;
    else if (p === 'src') condition.src = true;
  }
}

/**
 * Parse a logical condition and return the rest of the rule, including the target and parameters.
 * Example input is AND,((DOMAIN,a.com),(DST-PORT,443)),DIRECT,no-resolve.
 */
function parseLogic(
  type: string,
  text: string,
): { condition: RuleCondition; rest: string[] } | null {
  const comma = text.indexOf(',');
  const open = text.indexOf('(', comma);
  if (comma < 0 || open !== comma + 1) return null;
  const close = matchParen(text, open);
  if (close < 0) return null;
  const groups = splitGroups(text.slice(open + 1, close));
  if (!groups || groups.length === 0) return null;
  const children: RuleCondition[] = [];
  for (const group of groups) {
    const child = parseCondition(group);
    if (!child) return null;
    children.push(child);
  }
  if (type === 'NOT' && children.length !== 1) return null;
  const restText = text.slice(close + 1).replace(/^\s*,/, '');
  const rest = restText ? restText.split(',').map((s) => s.trim()) : [];
  return {
    condition: {
      type,
      payload: text.slice(open, close + 1),
      noResolve: false,
      src: false,
      children,
    },
    rest,
  };
}

/** Parse a condition without a target, e.g. DOMAIN-SUFFIX,a.com, IP-CIDR,1.0.0.0/8,no-resolve or a logical expression. */
export function parseCondition(text: string): RuleCondition | null {
  const trimmed = text.trim();
  const comma = trimmed.indexOf(',');
  const type = normalizeType(comma < 0 ? trimmed : trimmed.slice(0, comma));
  if (!type) return null;
  if (LOGIC_TYPES.has(type)) {
    const logic = parseLogic(type, trimmed);
    if (!logic) return null;
    applyParams(logic.condition, logic.rest);
    return logic.condition;
  }
  if (type === 'MATCH') return { type, payload: '', noResolve: false, src: false };
  if (comma < 0) return null;
  if (REGEX_TYPES.has(type)) {
    const pattern = trimmed.slice(comma + 1).trim();
    return pattern ? { type, payload: pattern, noResolve: false, src: false } : null;
  }
  const [payload = '', ...params] = trimmed
    .slice(comma + 1)
    .split(',')
    .map((s) => s.trim());
  if (!payload) return null;
  const condition: RuleCondition = { type, payload, noResolve: false, src: false };
  applyParams(condition, params);
  return condition;
}

export type RuleParseResult = { ok: true; rule: ParsedRule } | { ok: false; reason: string };

/** Users can keep notes and blank lines among their custom rules. Neither reaches routing or exports. */
export function isRuleComment(line: string): boolean {
  return /^\s*(#|$)/.test(line);
}

/** Parse a complete rule including its target. */
export function parseRuleLine(raw: string): RuleParseResult {
  const text = raw.trim();
  if (!text) return { ok: false, reason: coreMessage('Empty rule') };
  const comma = text.indexOf(',');
  if (comma < 0) return { ok: false, reason: coreMessage('Missing comma-separated fields') };
  const type = normalizeType(text.slice(0, comma));

  if (LOGIC_TYPES.has(type)) {
    const logic = parseLogic(type, text);
    if (!logic)
      return {
        ok: false,
        reason: coreMessage('Unbalanced parentheses or invalid conditions in a logical rule'),
      };
    const [target = '', ...params] = logic.rest;
    if (!target) return { ok: false, reason: coreMessage('Missing rule target (TARGET)') };
    applyParams(logic.condition, params);
    return { ok: true, rule: { ...logic.condition, raw: text, target } };
  }

  const parts = text.split(',').map((s) => s.trim());
  if (type === 'MATCH') {
    const target = parts[1] ?? '';
    if (!target) return { ok: false, reason: coreMessage('Missing rule target (TARGET)') };
    return {
      ok: true,
      rule: { type, payload: '', target, noResolve: false, src: false, raw: text },
    };
  }
  if (type === 'SUB-RULE') {
    return { ok: false, reason: coreMessage('SUB-RULE is currently unsupported') };
  }
  if (REGEX_TYPES.has(type) && parts.length > 3)
    parts.splice(1, parts.length - 2, text.slice(comma + 1, text.lastIndexOf(',')).trim());
  const [, payload = '', target = '', ...params] = parts;
  if (!payload) return { ok: false, reason: coreMessage('Missing match value (PAYLOAD)') };
  if (!target) return { ok: false, reason: coreMessage('Missing rule target (TARGET)') };
  const rule: ParsedRule = { type, payload, target, noResolve: false, src: false, raw: text };
  applyParams(rule, params);
  return { ok: true, rule };
}
