/**
 * Resolve identity by binding, name, optional exit IP lookup or fallback, in that order (ARCHITECTURE §10.1).
 * With no match, leave the identity unchanged. The caller supplies any lookup result.
 */
import type { IdentityBinding } from '../model/types.ts';
import { goRegexToJs } from '../util/regex.ts';
import { recognizeRegion } from './recognize.ts';
import { regionByCode } from './regions.ts';

export interface IdentityProfile {
  country?: string;
  timezone?: string;
  locales?: string[];
}

export interface IdentityRequest {
  /** Auto follows the exit proxy. Fixed mode always uses the fallback. */
  mode: 'auto' | 'fixed';
  /** Current path from group to proxy. Empty paths and paths ending in DIRECT or REJECT have no proxy. */
  via: string[];
  /** Bindings from x-proxyhelper.identity.bindings. */
  bindings?: IdentityBinding[];
  /** Optional exit IP lookup result. Lookups are off by default. */
  lookup?: { country?: string; timezone?: string } | null;
  /** Used when auto detection fails, or as the selected identity in fixed mode. */
  fallback?: IdentityProfile | null;
}

export type IdentitySource = 'binding' | 'name' | 'lookup' | 'fallback' | 'fixed';

export interface Identity {
  source: IdentitySource | 'none';
  /** Exit proxy at the end of the selection path. */
  exit: string | null;
  country?: string;
  timezone?: string;
  locales?: string[];
  /** Evidence to display in the UI, such as a matched binding, keyword or lookup result. */
  basis?: string;
  /** Reason for a source of none. */
  reason?: 'off' | 'direct' | 'unrecognized' | 'empty';
}

const NOT_PROXIED = new Set(['DIRECT', 'COMPATIBLE', 'REJECT', 'REJECT-DROP', 'PASS']);

/** "en-US, en" → ['en-US', 'en']. */
export function parseLocaleList(text: string | undefined): string[] {
  if (!text) return [];
  return text
    .split(/[,;\s]+/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

/** Start from region defaults and apply explicit overrides. */
function profileOf(
  country: string | undefined,
  timezone?: string,
  locales?: string[],
): IdentityProfile {
  const region = country ? regionByCode(country) : undefined;
  const out: IdentityProfile = {};
  if (region) out.country = region.code;
  const zone = timezone ?? region?.timezone;
  if (zone) out.timezone = zone;
  const langs = locales?.length ? locales : region?.locales;
  if (langs?.length) out.locales = [...langs];
  return out;
}

function isEmpty(profile: IdentityProfile): boolean {
  return !profile.timezone && !profile.locales?.length;
}

function expand(profile: IdentityProfile | null | undefined): IdentityProfile {
  return profile ? profileOf(profile.country, profile.timezone, profile.locales) : {};
}

function bindingMatcher(binding: IdentityBinding): (name: string) => boolean {
  if (binding.name !== undefined) return (name) => name === binding.name;
  if (binding.match !== undefined) {
    const converted = goRegexToJs(binding.match);
    if (!converted.ok) return () => false;
    const regex = new RegExp(converted.regex.source, converted.regex.flags);
    return (name) => regex.test(name);
  }
  return () => false;
}

function bindingLabel(binding: IdentityBinding): string {
  return binding.name !== undefined ? `name: ${binding.name}` : `match: ${binding.match ?? ''}`;
}

export function resolveIdentity(request: IdentityRequest): Identity {
  const exit = request.via.length ? request.via[request.via.length - 1]! : null;

  if (request.mode === 'fixed') {
    const fixed = expand(request.fallback);
    if (isEmpty(fixed)) return { source: 'none', exit, reason: 'empty' };
    return { source: 'fixed', exit, ...fixed };
  }

  if (!exit || NOT_PROXIED.has(exit)) return { source: 'none', exit, reason: 'direct' };

  // Check the proxy first, then its groups from innermost to outermost.
  const names = [exit, ...request.via.slice(0, -1).reverse()];

  const bindings = request.bindings ?? [];
  const matchers = bindings.map(bindingMatcher);
  for (const name of names) {
    for (let i = 0; i < bindings.length; i++) {
      if (!matchers[i]!(name)) continue;
      const binding = bindings[i]!;
      const profile = profileOf(binding.country, binding.timezone, parseLocaleList(binding.locale));
      if (isEmpty(profile)) continue;
      return { source: 'binding', exit, ...profile, basis: bindingLabel(binding) };
    }
  }

  for (const name of names) {
    const match = recognizeRegion(name);
    if (!match) continue;
    return {
      source: 'name',
      exit,
      country: match.country,
      timezone: match.timezone,
      locales: match.locales,
      basis: match.keyword,
    };
  }

  const lookup = request.lookup;
  if (lookup && (lookup.country || lookup.timezone)) {
    const profile = profileOf(lookup.country, lookup.timezone);
    if (!isEmpty(profile)) {
      return {
        source: 'lookup',
        exit,
        ...profile,
        basis: [lookup.country, lookup.timezone].filter(Boolean).join(' '),
      };
    }
  }

  const fallback = expand(request.fallback);
  if (!isEmpty(fallback)) return { source: 'fallback', exit, ...fallback };
  return { source: 'none', exit, reason: 'unrecognized' };
}

/** Build a Chrome-style Accept-Language header such as ja-JP,ja;q=0.9,en;q=0.8. */
export function acceptLanguage(locales: readonly string[]): string {
  return locales
    .map((tag, i) => (i === 0 ? tag : `${tag};q=${Math.max(0.1, 1 - i / 10).toFixed(1)}`))
    .join(',');
}
