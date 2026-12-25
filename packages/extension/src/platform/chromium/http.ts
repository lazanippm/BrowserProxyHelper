import { browser } from 'wxt/browser';
import type { HttpPort } from '../ports.ts';
import { createHttp, type UserAgentStrategy } from '../shared/http.ts';

/**
 * Chromium drops User-Agent headers supplied to fetch (S4). Rewrite them with a DNR session rule
 * scoped to the extension's own requests outside tabs (ADR-017).
 */
const UA_RULE_BASE = 9000;
let nextRuleId = UA_RULE_BASE;

const userAgentRule: UserAgentStrategy = async (url, userAgent, headers, task) => {
  if (!userAgent) return task(headers);
  const host = new URL(url).hostname;
  const id = nextRuleId++;
  if (nextRuleId > UA_RULE_BASE + 500) nextRuleId = UA_RULE_BASE;
  await browser.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: [
      {
        id,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [{ header: 'user-agent', operation: 'set', value: userAgent }],
        },
        condition: {
          requestDomains: [host],
          tabIds: [-1],
          initiatorDomains: [browser.runtime.id],
          resourceTypes: ['xmlhttprequest', 'other'],
        },
      },
    ],
  });
  try {
    return await task(headers);
  } finally {
    await browser.declarativeNetRequest
      .updateSessionRules({ removeRuleIds: [id] })
      .catch(() => undefined);
  }
};

export function createChromiumHttp(): HttpPort {
  return createHttp(userAgentRule);
}
