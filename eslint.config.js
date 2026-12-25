// Project-wide lint rules and package boundaries (docs/ARCHITECTURE.md, section 3).
// tools/lint-boundaries.test.ts exercises both valid and invalid imports.
import js from '@eslint/js';
import prettier from 'eslint-config-prettier/flat';
import pluginVue from 'eslint-plugin-vue';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const ARCH = ' (see docs/ARCHITECTURE.md, section 3)';

const EXTENSION_API_GLOBALS = ['chrome', 'browser'].map((name) => ({
  name,
  message: `Only packages/extension/src/platform may call extension APIs${ARCH}`,
}));

const HOST_GLOBALS = [
  'window',
  'self',
  'document',
  'navigator',
  'location',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'fetch',
  'XMLHttpRequest',
  'process',
  'Buffer',
  'require',
  '__dirname',
  '__filename',
].map((name) => ({
  name,
  message: `Pass browser and Node capabilities into core as parameters${ARCH}`,
}));

const NOT_IN_CORE = [
  'wxt',
  'wxt/*',
  '@wxt-dev/*',
  'vue',
  '@vue/*',
  '@proxyhelper/extension',
  '@proxyhelper/extension/*',
  '@proxyhelper/inject',
  '@proxyhelper/inject/*',
  'node:*',
];

const EXTENSION_BROWSER_MODULES = {
  group: ['wxt/browser', '@wxt-dev/browser', 'webextension-polyfill'],
  message: `Only src/platform may access extension APIs${ARCH}`,
};

/**
 * Later no-restricted-* rules replace earlier ones for files that match several patterns.
 * Each layer therefore defines both rules in full. An empty list disables a rule.
 */
function restrict({ globals: restrictedGlobals = [], patterns = [] }) {
  return {
    'no-restricted-globals': restrictedGlobals.length ? ['error', ...restrictedGlobals] : 'off',
    'no-restricted-imports': patterns.length ? ['error', { patterns }] : 'off',
  };
}

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/.output/**',
      '**/.wxt/**',
      '**/dist/**',
      'coverage/**',
      'test-results/**',
      'playwright-report/**',
      'spikes/**',
    ],
  },

  // Shared rules
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  ...pluginVue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
  },
  {
    // Skip type-aware checks for Vue components and JavaScript config files.
    files: ['**/*.vue', '**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    rules: {
      'vue/multi-word-component-names': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // TypeScript and vue-tsc check undefined names more precisely than no-undef.
    files: ['**/*.ts', '**/*.vue'],
    rules: { 'no-undef': 'off' },
  },
  {
    files: ['eslint.config.js', 'tools/**', 'tests/**', '**/*.config.ts'],
    languageOptions: { globals: globals.node },
  },

  // Layer boundaries
  {
    files: ['packages/core/src/**/*.ts'],
    ignores: ['packages/core/src/runtime/**', '**/*.test.ts'],
    rules: restrict({
      globals: [...EXTENSION_API_GLOBALS, ...HOST_GLOBALS],
      patterns: [
        {
          group: NOT_IN_CORE,
          message: `Core can only import platform-independent libraries${ARCH}`,
        },
      ],
    }),
  },
  {
    files: ['packages/core/src/runtime/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: restrict({
      globals: [...EXTENSION_API_GLOBALS, ...HOST_GLOBALS],
      patterns: [{ regex: '.*', message: `The PAC runtime must serialize without imports${ARCH}` }],
    }),
  },
  {
    files: ['packages/inject/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: restrict({
      globals: EXTENSION_API_GLOBALS.map((g) => ({
        ...g,
        message: `Page scripts cannot access extension APIs${ARCH}`,
      })),
      patterns: [
        {
          group: ['@proxyhelper/*', 'wxt', 'wxt/*', '@wxt-dev/*', 'vue', '@vue/*'],
          message: `The injection bundle must be self-contained${ARCH}`,
        },
      ],
    }),
  },
  {
    // Capture unbound native methods such as Date.prototype.getTime before page scripts run.
    // The patches call them with Reflect.apply (packages/inject/src/natives.ts).
    files: ['packages/inject/src/**/*.ts'],
    rules: { '@typescript-eslint/unbound-method': 'off' },
  },
  {
    // Extension code must go through the platform adapters by default.
    files: ['packages/extension/src/**/*.{ts,vue}'],
    rules: restrict({ globals: EXTENSION_API_GLOBALS, patterns: [EXTENSION_BROWSER_MODULES] }),
  },
  {
    files: ['packages/extension/src/platform/**/*.ts'],
    rules: restrict({
      patterns: [
        {
          group: ['**/background/**', '**/ui/**', '**/messaging/**', '**/storage/**', 'vue'],
          message: `Platform adapters cannot depend on higher layers${ARCH}`,
        },
      ],
    }),
  },
  {
    files: ['packages/extension/src/background/**/*.ts'],
    rules: restrict({
      globals: EXTENSION_API_GLOBALS,
      patterns: [
        EXTENSION_BROWSER_MODULES,
        {
          group: ['**/platform/*/**'],
          message: `Background services depend on platform/ports. Entrypoints inject the adapters${ARCH}`,
        },
        { group: ['**/ui/**', 'vue'], message: `Background services cannot import UI code${ARCH}` },
      ],
    }),
  },
  {
    files: [
      'packages/extension/src/ui/**/*.{ts,vue}',
      'packages/extension/src/entrypoints/popup/**/*.{ts,vue}',
      'packages/extension/src/entrypoints/options/**/*.{ts,vue}',
    ],
    rules: restrict({
      globals: EXTENSION_API_GLOBALS,
      patterns: [
        EXTENSION_BROWSER_MODULES,
        {
          group: ['**/background/**', '**/platform/**', '**/storage/**'],
          message: `The UI must access background services through messaging${ARCH}`,
        },
      ],
    }),
  },
  {
    files: ['packages/extension/src/entrypoints/background.ts'],
    rules: restrict({
      globals: EXTENSION_API_GLOBALS,
      patterns: [
        EXTENSION_BROWSER_MODULES,
        {
          group: ['**/ui/**', 'vue'],
          message: `The background entrypoint cannot import UI code${ARCH}`,
        },
      ],
    }),
  },

  // Keep this last so Prettier owns formatting.
  prettier,
);
