import { browser, type Browser } from 'wxt/browser';
import type {
  HeaderPort,
  IdentityScope,
  PrivacyPort,
  ScriptPort,
  ScriptRegistration,
} from '../ports.ts';

const SCRIPT_ID = 'ph-identity';
const KEPT_SCRIPT_ID = 'ph-identity-kept';
const ZONES_FILE = 'inject/zones.json';

const matchPatterns = (domains: string[], hosts: string[]) => [
  ...domains.flatMap((d) => [`*://${d}/*`, `*://*.${d}/*`]),
  ...hosts.map((host) => `*://${host}/*`),
];

/** Exclusions inside a kept domain. They come from the user and win over it. */
const excludedInKept = ({ excluded, kept }: IdentityScope) => {
  const domains = new Set(kept);
  return excluded.filter((domain) => {
    for (let at = domain.indexOf('.'); at >= 0; at = domain.indexOf('.', at + 1)) {
      if (domains.has(domain.slice(at + 1))) return true;
    }
    return false;
  });
};

/**
 * Register scripts in file order before page scripts at document_start in the MAIN world of all frames,
 * including those that inherit their origin such as about:blank. Unregister first to replace all options (ADR-009, S3).
 * Exclusions have no exceptions of their own, so kept domains need a second registration. No page matches both.
 */
export function createScriptPort(): ScriptPort {
  let zones: Promise<ReadonlySet<string>> | null = null;
  return {
    async setIdentityScripts(registration: ScriptRegistration | null) {
      const existing = await browser.scripting.getRegisteredContentScripts({
        ids: [SCRIPT_ID, KEPT_SCRIPT_ID],
      });
      if (existing.length)
        await browser.scripting.unregisterContentScripts({ ids: existing.map(({ id }) => id) });
      if (!registration) return;
      const script = (id: string, matches: string[], excluded: string[]) => {
        const options: Browser.scripting.RegisteredContentScript = {
          id,
          js: registration.files,
          matches,
          runAt: 'document_start',
          allFrames: true,
          matchOriginAsFallback: true,
          world: 'MAIN',
          persistAcrossSessions: true,
        };
        const patterns = matchPatterns(excluded, registration.scope.exactExcluded);
        if (patterns.length) options.excludeMatches = patterns;
        return options;
      };
      const { scope } = registration;
      const scripts = [script(SCRIPT_ID, ['<all_urls>'], scope.excluded)];
      if (scope.kept.length || scope.exactKept.length)
        scripts.push(
          script(KEPT_SCRIPT_ID, matchPatterns(scope.kept, scope.exactKept), excludedInKept(scope)),
        );
      await browser.scripting.registerContentScripts(scripts);
    },
    timeZones() {
      // WXT's PublicPath type does not include files generated at build time.
      const url = (browser.runtime as { getURL(path: string): string }).getURL(`/${ZONES_FILE}`);
      zones ??= fetch(url)
        .then((response) => response.json() as Promise<string[]>)
        .then((list) => new Set(list));
      return zones;
    },
  };
}

const ACCEPT_LANGUAGE_RULE = 1;
const KEPT_ACCEPT_LANGUAGE_RULE = 2;
const FIRST_EXACT_RULE = 3;

/**
 * DNR requestDomains also matches every subdomain. Constrain the number of host labels so an
 * exception for "example.test" never matches "www.example.test". Group by label count to use a
 * handful of fixed-size expressions even when the profile lists thousands of hosts.
 */
function exactConditions(hosts: string[]) {
  const byDepth = new Map<number, string[]>();
  for (const host of hosts) {
    const dots = host.split('.').length - 1;
    const group = byDepth.get(dots) ?? [];
    group.push(host);
    byDepth.set(dots, group);
  }
  return [...byDepth].map(([dots, requestDomains]) => ({
    requestDomains,
    regexFilter: `^[a-z]+://([^/?#@]*@)?([^.@:/?#]+\\.){${dots}}[^.@:/?#]+\\.?([:/?#]|$)`,
  }));
}

/**
 * Apply Accept-Language to all resource types with dynamic rules for the same sites as the scripts.
 * Without resourceTypes, DNR skips main documents.
 */
export function createHeaderPort(
  resourceTypes: Browser.declarativeNetRequest.ResourceType[],
): HeaderPort {
  return {
    async setAcceptLanguage(value, scope) {
      const rules: Browser.declarativeNetRequest.Rule[] = [];
      const addRule = (
        header: string | null,
        id: number,
        condition: Browser.declarativeNetRequest.RuleCondition,
      ) => {
        rules.push({
          id,
          priority: id >= FIRST_EXACT_RULE ? 2 : 1,
          // An exact direct host must suppress our broader language override for this request.
          action:
            header === null
              ? { type: 'allow' }
              : {
                  type: 'modifyHeaders',
                  requestHeaders: [{ header: 'accept-language', operation: 'set', value: header }],
                },
          condition: {
            ...condition,
            resourceTypes,
            // Leave the extension's own requests, including subscriptions and latency tests, unchanged.
            excludedInitiatorDomains: [browser.runtime.id],
          },
        });
      };
      if (value) {
        addRule(
          value,
          ACCEPT_LANGUAGE_RULE,
          scope.excluded.length ? { excludedRequestDomains: scope.excluded } : {},
        );
        if (scope.kept.length) {
          const excluded = excludedInKept(scope);
          addRule(value, KEPT_ACCEPT_LANGUAGE_RULE, {
            requestDomains: scope.kept,
            ...(excluded.length ? { excludedRequestDomains: excluded } : {}),
          });
        }
        let id = FIRST_EXACT_RULE;
        for (const condition of exactConditions(scope.exactExcluded))
          addRule(null, id++, condition);
        for (const condition of exactConditions(scope.exactKept)) addRule(value, id++, condition);
      }
      // The number of exact-host rules can shrink. Dynamic rules are reserved for identity.
      const previous = await browser.declarativeNetRequest.getDynamicRules();
      await browser.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: previous.map(({ id }) => id),
        addRules: rules,
      });
    },
  };
}

/** WebRTC leak protection uses privacy.network.webRTCIPHandlingPolicy, as does WebRTC Control. */
export function createPrivacyPort(): PrivacyPort {
  const setting = () => browser.privacy?.network?.webRTCIPHandlingPolicy;
  return {
    async getWebRtc() {
      const target = setting();
      if (!target) return null;
      const details = await target.get({});
      return { value: String(details.value), control: details.levelOfControl };
    },
    async setWebRtc(policy) {
      const target = setting();
      if (!target) return;
      if (policy === null) await target.clear({});
      else await target.set({ value: policy as Browser.privacy.IPHandlingPolicy });
    },
    onWebRtcChanged(listener) {
      const target = setting();
      if (!target) return () => undefined;
      const handler = () => listener();
      target.onChange.addListener(handler);
      return () => target.onChange.removeListener(handler);
    },
  };
}
