/**
 * mihomo uses Go regular expressions with RE2 syntax, while JavaScript engines can backtrack.
 * Translate common Go constructs and reject obvious backtracking risks (ARCHITECTURE §11).
 */

import { coreMessage } from '../i18n/messages.ts';

export interface JsRegex {
  source: string;
  flags: string;
}

export type RegexResult = { ok: true; regex: JsRegex } | { ok: false; reason: string };

/** Nested quantifiers such as (a+)+, (\w*)* and (a|b+){2,} can cause exponential backtracking. */
const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,?\d*\})/;

export function goRegexToJs(pattern: string): RegexResult {
  let source = pattern;
  let flags = '';

  // Leading inline flags such as (?i), (?is) and (?s)
  const leading = /^\(\?([imsU]+)\)/.exec(source);
  if (leading) {
    const goFlags = leading[1]!;
    if (goFlags.includes('U'))
      return { ok: false, reason: coreMessage('The ungreedy mode flag (?U) is unsupported') };
    if (goFlags.includes('i')) flags += 'i';
    if (goFlags.includes('m')) flags += 'm';
    if (goFlags.includes('s')) flags += 's';
    source = source.slice(leading[0].length);
  }
  if (/\(\?[imsU]+\)/.test(source)) {
    return {
      ok: false,
      reason: coreMessage('Inline flags such as (?i) must appear at the start of the pattern'),
    };
  }

  source = source
    .replace(/\(\?P</g, '(?<') // Named capture group
    .replace(/\\A/g, '^')
    .replace(/\\z/g, '$');

  // Expand Go Unicode classes such as \pL and \PN to \p{L} and \P{N} with the u flag.
  if (/\\[pP][A-Z]/.test(source)) {
    source = source.replace(/\\([pP])([A-Z])/g, '\\$1{$2}');
    flags += 'u';
  } else if (/\\[pP]\{/.test(source)) {
    flags += 'u';
  }

  if (NESTED_QUANTIFIER.test(source)) {
    return {
      ok: false,
      reason: coreMessage('Nested quantifiers may cause excessive backtracking in the browser'),
    };
  }

  try {
    new RegExp(source, flags);
  } catch (error) {
    return {
      ok: false,
      reason: coreMessage(
        'Invalid regular expression — {0}',
        error instanceof Error ? error.message : String(error),
      ),
    };
  }
  return { ok: true, regex: { source, flags } };
}

/** Compile filter or exclude-filter. Match any of the backtick-separated expressions. */
export function compileNameFilter(
  pattern: string,
): { ok: true; test: (name: string) => boolean } | { ok: false; reason: string } {
  const parts = pattern.split('`').filter((p) => p.length > 0);
  const regexes: RegExp[] = [];
  for (const part of parts) {
    const result = goRegexToJs(part);
    if (!result.ok) return result;
    regexes.push(new RegExp(result.regex.source, result.regex.flags));
  }
  return { ok: true, test: (name) => regexes.some((r) => r.test(name)) };
}

/** Convert * and ? wildcards to a JavaScript regular expression matching the entire string. */
export function globToRegexSource(glob: string): string {
  let out = '^';
  for (const char of glob) {
    if (char === '*') out += '.*';
    else if (char === '?') out += '.';
    else out += char.replace(/[\\^$.|+()[\]{}]/g, '\\$&');
  }
  return `${out}$`;
}
