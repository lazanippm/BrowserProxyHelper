import { setCoreLanguage } from '@proxyhelper/core';

export type Language = 'en' | 'zh-CN';
export type LanguagePreference = Language | 'auto';

export const DEFAULT_LANGUAGE: Language = 'en';

/** Only the explicit “Follow browser” setting depends on the host locale. */
export function resolveLanguage(preference: LanguagePreference): Language {
  if (preference !== 'auto') return preference;
  return typeof navigator !== 'undefined' && /^zh(?:-|$)/i.test(navigator.language)
    ? 'zh-CN'
    : DEFAULT_LANGUAGE;
}

// UI pages and the service worker have separate module instances.
let language: Language = DEFAULT_LANGUAGE;
setCoreLanguage(language);

export function applyLanguage(preference: LanguagePreference): void {
  language = resolveLanguage(preference);
  setCoreLanguage(language);
}

export function currentLanguage(): Language {
  return language;
}
