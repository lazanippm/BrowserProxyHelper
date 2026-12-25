import { describe, expect, it } from 'vitest';
import { browserVersion, checkPackage } from './release.ts';

describe('Browser release versions', () => {
  it.each(['0.0.1', '1.2.3', '65535.10.0'])('accepts v%s', (version) => {
    expect(browserVersion('v' + version)).toBe(version);
  });

  it.each([
    '1.2.3',
    'v0.0.0',
    'v1.2',
    'v1.02.3',
    'v65536.0.1',
    'v1.2.3.4',
    'v1.2.3-beta',
    'v1.2.3\nextra=value',
  ])('rejects %j', (tag) => {
    expect(() => browserVersion(tag)).toThrow();
  });
});

describe('Release packages', () => {
  const files = [
    'manifest.json',
    'background.js',
    'options.html',
    'popup.html',
    'inject/apply.js',
    'inject/zones.json',
    '_locales/en/messages.json',
    '_locales/zh_CN/messages.json',
    'icon/16.png',
    'assets/options-A1.css',
    'chunks/popup-abc.js',
  ];
  const version = '1.2.3';
  const chromium = {
    version,
    manifest_version: 3,
    background: { service_worker: 'background.js' },
  };
  const firefox = {
    version,
    manifest_version: 3,
    background: { scripts: ['background.js'] },
    browser_specific_settings: { gecko: { id: 'test@example.org' } },
  };

  it('checks the browser family, manifest version and tag', () => {
    checkPackage('chrome', version, files, chromium);
    checkPackage('edge', version, files, chromium);
    checkPackage('firefox', version, files, firefox);
    expect(() => checkPackage('edge', version, files, firefox)).toThrow();
    expect(() => checkPackage('firefox', version, files, chromium)).toThrow();
    expect(() => checkPackage('chrome', '1.2.4', files, chromium)).toThrow();
    expect(() =>
      checkPackage('chrome', version, files, { ...chromium, manifest_version: 2 }),
    ).toThrow();
  });

  it('rejects missing entries, duplicate manifests and unexpected files', () => {
    expect(() => checkPackage('chrome', version, files.slice(1), chromium)).toThrow();
    for (const path of [
      'manifest.json',
      '.env',
      'private.key',
      'src/a.ts',
      'browser.zip',
      'foo.js.map',
    ]) {
      expect(() => checkPackage('chrome', version, [...files, path], chromium)).toThrow();
    }
  });
});
