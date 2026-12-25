/**
 * Language tags and time zone aliases for the generated injection files (one per value, ADR-009).
 * Only listed tags are available. Time zones include all zones reported by Intl at build time plus aliases.
 */
import { REGIONS } from './regions.ts';

/** Common language tags grouped by language for the settings menu. */
// prettier-ignore
const COMMON_LANGUAGES = [
  'zh-CN', 'zh-TW', 'zh-HK', 'zh-SG', 'zh',
  'en-US', 'en-GB', 'en-AU', 'en-CA', 'en-IN', 'en-NZ', 'en-SG', 'en-ZA', 'en-IE', 'en',
  'ja-JP', 'ja', 'ko-KR', 'ko',
  'fr-FR', 'fr-CA', 'fr-BE', 'fr-CH', 'fr',
  'de-DE', 'de-AT', 'de-CH', 'de',
  'es-ES', 'es-MX', 'es-419', 'es-AR', 'es',
  'pt-BR', 'pt-PT', 'pt',
  'it-IT', 'it', 'ru-RU', 'ru', 'uk-UA', 'uk', 'pl-PL', 'pl',
  'nl-NL', 'nl', 'sv-SE', 'sv', 'da-DK', 'da', 'fi-FI', 'fi', 'nb-NO', 'nb', 'no',
  'cs-CZ', 'cs', 'sk-SK', 'sk', 'hu-HU', 'hu', 'ro-RO', 'ro', 'bg-BG', 'bg', 'el-GR', 'el',
  'tr-TR', 'tr', 'ar-SA', 'ar-EG', 'ar-AE', 'ar', 'he-IL', 'he', 'fa-IR', 'fa',
  'hi-IN', 'hi', 'bn-BD', 'bn', 'ur-PK', 'ur', 'ta-IN', 'ta', 'te-IN', 'te',
  'th-TH', 'th', 'vi-VN', 'vi', 'id-ID', 'id', 'ms-MY', 'ms', 'fil-PH', 'fil',
  'sr-RS', 'sr', 'hr-HR', 'hr', 'sl-SI', 'sl', 'lt-LT', 'lt', 'lv-LV', 'lv', 'et-EE', 'et',
];

function unique(list: string[]): string[] {
  return [...new Set(list)];
}

/** Generate a separate value file for each language tag at build time. */
export const INJECT_LANGUAGES: readonly string[] = unique([
  ...COMMON_LANGUAGES,
  ...REGIONS.flatMap((r) => r.locales),
]);

/** Language choices in settings. */
export const LANGUAGE_CHOICES: readonly string[] = unique(COMMON_LANGUAGES);

/**
 * Generate files for both legacy CLDR names and newer IANA names. Chrome canonicalizes to
 * names such as Asia/Calcutta, while Firefox uses names such as Asia/Kolkata.
 */
export const TIME_ZONE_ALIASES: ReadonlyArray<readonly [cldr: string, iana: string]> = [
  ['Africa/Asmera', 'Africa/Asmara'],
  ['America/Buenos_Aires', 'America/Argentina/Buenos_Aires'],
  ['America/Catamarca', 'America/Argentina/Catamarca'],
  ['America/Coral_Harbour', 'America/Atikokan'],
  ['America/Cordoba', 'America/Argentina/Cordoba'],
  ['America/Godthab', 'America/Nuuk'],
  ['America/Indianapolis', 'America/Indiana/Indianapolis'],
  ['America/Jujuy', 'America/Argentina/Jujuy'],
  ['America/Louisville', 'America/Kentucky/Louisville'],
  ['America/Mendoza', 'America/Argentina/Mendoza'],
  ['Asia/Calcutta', 'Asia/Kolkata'],
  ['Asia/Katmandu', 'Asia/Kathmandu'],
  ['Asia/Rangoon', 'Asia/Yangon'],
  ['Asia/Saigon', 'Asia/Ho_Chi_Minh'],
  ['Atlantic/Faeroe', 'Atlantic/Faroe'],
  ['Europe/Kiev', 'Europe/Kyiv'],
  ['Pacific/Enderbury', 'Pacific/Kanton'],
  ['Pacific/Ponape', 'Pacific/Pohnpei'],
  ['Pacific/Truk', 'Pacific/Chuuk'],
];
