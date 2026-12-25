import { browser, type Browser } from 'wxt/browser';
import type { HeaderPort, PrivacyPort, ScriptPort, ScriptRegistration } from '../ports.ts';

const SCRIPT_ID = 'ph-identity';
const ZONES_FILE = 'inject/zones.json';

/**
 * Register scripts in file order before page scripts at document_start in the MAIN world of all frames,
 * including inherited origins where supported. Unregister first to replace all options (ADR-009, S3).
 */
export function createScriptPort(options: { matchOriginAsFallback: boolean }): ScriptPort {
  let zones: Promise<ReadonlySet<string>> | null = null;
  return {
    async setIdentityScripts(registration: ScriptRegistration | null) {
      const existing = await browser.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
      if (existing.length) await browser.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
      if (!registration) return;
      const script: Browser.scripting.RegisteredContentScript = {
        id: SCRIPT_ID,
        js: registration.files,
        matches: ['<all_urls>'],
        runAt: 'document_start',
        allFrames: true,
        world: 'MAIN',
        persistAcrossSessions: true,
      };
      if (options.matchOriginAsFallback) script.matchOriginAsFallback = true;
      if (registration.excludeMatches.length) script.excludeMatches = registration.excludeMatches;
      await browser.scripting.registerContentScripts([script]);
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

/** Apply Accept-Language to all resource types in one dynamic rule. Without resourceTypes, DNR skips main documents. */
export function createHeaderPort(
  resourceTypes: Browser.declarativeNetRequest.ResourceType[],
): HeaderPort {
  return {
    async setAcceptLanguage(value, excludedDomains) {
      const rules: Browser.declarativeNetRequest.Rule[] = [];
      if (value) {
        const condition: Browser.declarativeNetRequest.RuleCondition = {
          resourceTypes,
          // Leave the extension's own requests, including subscriptions and latency tests, unchanged.
          excludedInitiatorDomains: [browser.runtime.id],
        };
        if (excludedDomains.length) condition.excludedRequestDomains = excludedDomains;
        rules.push({
          id: ACCEPT_LANGUAGE_RULE,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [{ header: 'accept-language', operation: 'set', value }],
          },
          condition,
        });
      }
      await browser.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: [ACCEPT_LANGUAGE_RULE],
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
