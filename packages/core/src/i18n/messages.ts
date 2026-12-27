import { zhCN } from './zh-CN.ts';

type CoreLanguage = 'en' | 'zh-CN';
let language: CoreLanguage = 'en';

/** Set the language for subsequent diagnostics in this JavaScript context. */
export function setCoreLanguage(value: CoreLanguage): void {
  language = value;
}

/** Keep stable diagnostic codes and translate only the accompanying text. */
export function coreMessage(message: keyof typeof zhCN, ...values: unknown[]): string {
  const template = language === 'zh-CN' ? zhCN[message] : message;
  return template.replace(/\{(\d+)\}/g, (_, index: string) => String(values[Number(index)]));
}

/**
 * Registry notes stay in English for documentation. Translate those shown in diagnostics and drop
 * references such as (ADR-008) that only help readers of the documentation.
 */
export function localizedNote(note: string | undefined): string {
  if (!note) return coreMessage('Unsupported');
  const text =
    language === 'zh-CN' && Object.hasOwn(zhCN, note) ? zhCN[note as keyof typeof zhCN] : note;
  return text.replace(/\s*[(（](COMPAT |ADR-|S\d)[^)）]*[)）]/g, '');
}
