import { browser } from 'wxt/browser';

/** Extension version from manifest.version. */
export function getExtensionVersion(): string {
  return browser.runtime.getManifest().version;
}
