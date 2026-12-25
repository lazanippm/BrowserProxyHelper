import { applyLanguage, currentLanguage } from './language.ts';
import { zhCN } from './zh-CN.ts';

/** Platform, storage and background messages. The engine refreshes the language on each build. */
const en = {
  'rpc.noResponse': 'No response from the background for {method}',
  'profile.default': 'Default profile',
  'profile.localDefault': 'Local profile',
  'profile.unnamed': 'Untitled profile',
  'profile.notFound': 'Profile not found',
  'profile.badUrl': 'Subscription URL must start with http:// or https://',
  'profile.httpStatus': 'Subscription server returned HTTP {status}',
  'profile.downloadFailed': 'Subscription download failed: {error}',
  'profile.readOnly': 'To edit this subscription, export it and import it as a local profile.',
  'profile.empty': 'The subscription has not been downloaded yet',
  'profile.emptyWithError': 'The profile has no content yet: {error}',
  'proxy.notControllable': 'Browser policy prevents extensions from changing proxy settings',
  'proxy.otherExtension': 'Disable the other extension that controls proxy settings first',
  'group.auto': 'Auto-select',
  'group.notFound': 'Group not found: {group}',
  'group.notMember': '{proxy} is not a member of {group}',
  'proxy.unusable': '{proxy} cannot be used in the browser: {reason}',
  'health.disabled': 'Turn on the proxy to run latency tests',
  'http.tooLarge': 'Response too large ({size} characters, limit {max})',
  'storage.indexedDb': 'Cannot open IndexedDB',
  'storage.indexedDbFailed': 'IndexedDB operation failed',
  'storage.tooNew':
    'Update the extension to read storage version {current}. This build supports version {supported}.',
  'storage.noMigration': 'Missing migration from version {version}',
  'identity.badZone': 'Invalid time zone: {zone}',
  'identity.noZoneFile': 'This build has no data file for time zone {zone}',
  'identity.badLocale': 'Invalid language tag: {tag}',
  'identity.noLocaleFile':
    'This build has no data for language {tag}. Pages will not see this language.',
  'identity.applyFailed': 'Could not apply the identity. {error}',
  'badge.off': 'OFF',
  'badge.global': 'G',
  'badge.direct': 'D',
  'badge.title.off': 'ProxyHelper · Off',
  'badge.mode.rule': 'Rules',
  'badge.mode.global': 'Global',
  'badge.mode.direct': 'Direct',
  'menu.proxy': 'Always proxy this site',
  'menu.direct': 'Always connect directly',
  'menu.follow': 'Follow rules for this site',
} as const;

export type BackgroundMessage = keyof typeof en;

export { applyLanguage as setMessageLanguage, currentLanguage as messageLanguage };

export function msg(key: BackgroundMessage, params: Record<string, string | number> = {}): string {
  const dictionary: Record<BackgroundMessage, string> = currentLanguage() === 'zh-CN' ? zhCN : en;
  return dictionary[key].replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}
