import { defineConfig } from 'wxt';
import { buildInjectAssets } from '../../tools/inject-assets.ts';

/** Keep the Firefox extension ID stable after publishing to AMO (docs/STORE.md). */
const GECKO_ID = '{376cd751-8161-4e83-ad9a-976059ba6d38}';
const releaseVersion = process.env.PROXYHELPER_VERSION;

// See docs/ARCHITECTURE.md §11 for permissions and public/_locales for names, descriptions and commands.
export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-vue'],
  // Keep imports explicit so dependencies and layer boundaries are easy to check.
  imports: false,
  manifest: ({ browser }) => {
    const firefox = browser === 'firefox';
    return {
      name: '__MSG_extName__',
      description: '__MSG_extDescription__',
      default_locale: 'en',
      ...(releaseVersion ? { version: releaseVersion } : {}),
      ...(firefox
        ? {
            browser_specific_settings: {
              gecko: {
                id: GECKO_ID,
                // Firefox supports dynamic MAIN world content scripts from version 128.
                strict_min_version: '128.0',
                // The extension collects no data (docs/PRIVACY.md).
                data_collection_permissions: { required: ['none'] },
              },
            },
          }
        : { minimum_chrome_version: '120' }),
      permissions: [
        'proxy',
        'storage',
        'unlimitedStorage',
        'alarms',
        'webRequest',
        // Supply proxy credentials through webRequestAuthProvider (asyncBlocking) on Chromium and webRequestBlocking on Firefox.
        firefox ? 'webRequestBlocking' : 'webRequestAuthProvider',
        'declarativeNetRequest',
        'contextMenus',
        // Register time zone and language overrides (ARCHITECTURE §10.3).
        'scripting',
        // WebRTC leak protection is on by default and requires this permission (ADR-019).
        'privacy',
      ],
      host_permissions: ['<all_urls>'],
      // Firefox adds upgrade-insecure-requests to its default policy, which breaks HTTP subscriptions,
      // latency tests and exit lookups. This is the Chromium default.
      ...(firefox
        ? {
            content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" },
          }
        : {}),
      commands: {
        'toggle-enabled': {
          description: '__MSG_cmdToggle__',
          suggested_key: { default: 'Alt+Shift+P' },
        },
        'cycle-mode': { description: '__MSG_cmdCycleMode__' },
        'site-proxy': { description: '__MSG_cmdSiteProxy__' },
        'site-direct': { description: '__MSG_cmdSiteDirect__' },
      },
    };
  },
  zip: {
    // GitHub builds ship only the browser packages. Keep source review archives local.
    ...(releaseVersion || process.env.GITHUB_ACTIONS ? { zipSources: false } : {}),
    artifactTemplate: 'proxyhelper-{{version}}-{{browser}}.zip',
    sourcesTemplate: 'proxyhelper-{{version}}-sources.zip',
    // Include core, inject and tools so AMO reviewers can rebuild from source.
    sourcesRoot: '../..',
    excludeSources: [
      '**/node_modules/**',
      '**/.output/**',
      '**/.wxt/**',
      'spikes/.cache/**',
      'test-results/**',
      'playwright-report/**',
      '.git/**',
      '.claude/**',
      'AGENTS.md',
    ],
  },
  hooks: {
    // Generate injection scripts and value files at build time with tools/inject-assets.ts.
    'build:publicAssets': async (wxt, files) => {
      files.push(...(await buildInjectAssets({ minify: wxt.config.mode === 'production' })));
    },
  },
});
