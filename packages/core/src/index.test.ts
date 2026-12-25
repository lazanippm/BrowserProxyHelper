import { describe, expect, it } from 'vitest';
import {
  X_PROXYHELPER_VERSION,
  parseShareLinks,
  parseSubscription,
  proxyUsability,
  setCoreLanguage,
  buildPresetConfig,
} from './index.ts';

describe('@proxyhelper/core', () => {
  it('exports the x-proxyhelper format version', () => {
    expect(X_PROXYHELPER_VERSION).toBe(1);
  });
});

describe('Diagnostic language', () => {
  it('defaults to English and localizes subsequent messages without changing codes or routing names', () => {
    const defaults = buildPresetConfig([], 'gfw');
    const failure = () => parseSubscription('').diagnostics[0];
    const unsupported = () => {
      const result = proxyUsability({ name: 'test', type: 'vmess' }, 'chromium');
      return result.usable ? '' : result.reason;
    };
    expect(failure()).toMatchObject({
      code: 'subscription.empty',
      message: 'The subscription is empty',
    });
    expect(unsupported()).toContain('custom protocol');
    try {
      setCoreLanguage('zh-CN');
      expect(failure()).toMatchObject({ code: 'subscription.empty', message: '订阅内容为空' });
      expect(parseShareLinks('invalid').diagnostics[0]?.path).toBe('第 1 行');
      expect(unsupported()).toContain('自定义协议');
      expect(buildPresetConfig([], 'gfw')).toEqual(defaults);
    } finally {
      setCoreLanguage('en');
    }
    expect(parseShareLinks('invalid').diagnostics[0]?.path).toBe('Line 1');
  });
});
