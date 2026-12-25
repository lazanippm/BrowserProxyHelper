import { parseSubscription } from '@proxyhelper/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../storage/schema.ts';
import { currentLanguage, setLanguage, t, type MessageKey } from '../ui/i18n.ts';
import { zhCN as uiChinese } from '../ui/zh-CN.ts';
import { messageLanguage, msg, setMessageLanguage, type BackgroundMessage } from './messages.ts';
import { zhCN as backgroundChinese } from './zh-CN.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  setLanguage('en');
});

describe('Extension language', () => {
  it('defaults to English even when the browser uses Chinese', () => {
    vi.stubGlobal('navigator', { language: 'zh-CN' });
    expect(DEFAULT_SETTINGS.language).toBe('en');
    setLanguage(DEFAULT_SETTINGS.language);
    expect(t('common.settings')).toBe('Settings');
    setMessageLanguage(DEFAULT_SETTINGS.language);
    expect(msg('profile.default')).toBe('Default profile');
    expect(parseSubscription('').diagnostics[0]?.message).toBe('The subscription is empty');
  });

  it('honors an explicit language in the UI, page metadata, background and core diagnostics', () => {
    vi.stubGlobal('navigator', { language: 'en-US' });
    const documentElement = { lang: 'en' };
    vi.stubGlobal('document', { documentElement });
    setLanguage('zh-CN');
    expect(documentElement.lang).toBe('zh-CN');
    expect(t('common.settings')).toBe('设置');
    expect(['A', 'B'].join(t('common.listSeparator'))).toBe('A、B');
    expect(parseSubscription('').diagnostics[0]?.message).toBe('订阅内容为空');
    setLanguage('en');
    expect(documentElement.lang).toBe('en');
    expect(['A', 'B'].join(t('common.listSeparator'))).toBe('A, B');
    setMessageLanguage('zh-CN');
    expect(msg('profile.default')).toBe('默认配置');
    expect(parseSubscription('').diagnostics[0]?.message).toBe('订阅内容为空');
  });

  it('rechecks the browser locale when switching to automatic selection', () => {
    vi.stubGlobal('navigator', { language: 'zh-Hans-CN' });
    setLanguage('auto');
    expect(currentLanguage()).toBe('zh-CN');
    vi.stubGlobal('navigator', { language: 'de-DE' });
    setLanguage('auto');
    expect(currentLanguage()).toBe('en');
    setMessageLanguage('zh-CN');
    setMessageLanguage('auto');
    expect(messageLanguage()).toBe('en');
    vi.stubGlobal('navigator', undefined);
    setMessageLanguage('auto');
    expect(messageLanguage()).toBe('en');
  });

  it('keeps the same interpolation parameters in both dictionaries', () => {
    const placeholders = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();
    setLanguage('en');
    for (const key of Object.keys(uiChinese) as MessageKey[]) {
      expect(placeholders(t(key)), key).toEqual(placeholders(uiChinese[key]));
    }
    for (const key of Object.keys(backgroundChinese) as BackgroundMessage[]) {
      expect(placeholders(msg(key)), key).toEqual(placeholders(backgroundChinese[key]));
    }
  });
});
