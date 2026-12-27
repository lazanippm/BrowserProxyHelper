import { browser } from 'wxt/browser';
import type { SiteAccessPort } from '../ports.ts';

/** Users can withdraw this at any time from the browser's extension settings or toolbar menu. */
const ALL_SITES = { origins: ['<all_urls>'] };

export function createSiteAccess(): SiteAccessPort {
  return {
    granted: () => browser.permissions.contains(ALL_SITES),
    onChanged(listener) {
      const handler = () => listener();
      browser.permissions.onAdded.addListener(handler);
      browser.permissions.onRemoved.addListener(handler);
      return () => {
        browser.permissions.onAdded.removeListener(handler);
        browser.permissions.onRemoved.removeListener(handler);
      };
    },
  };
}

/** Ask the user to allow access again. The browser accepts this only during a click in an extension page. */
export const requestSiteAccess = () => browser.permissions.request(ALL_SITES);
