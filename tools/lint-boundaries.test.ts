// Check allowed and forbidden dependencies against the real ESLint configuration.
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));

// These virtual files have no TypeScript project. Test the boundary rules in isolation.
const eslint = new ESLint({ cwd: root, overrideConfig: tseslint.configs.disableTypeChecked });

async function boundaryErrors(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === 'no-restricted-imports' || m.ruleId === 'no-restricted-globals')
    .map((m) => m.ruleId ?? '');
}

const cases: Array<{ name: string; file: string; code: string; violates: boolean }> = [
  {
    name: 'core cannot import extension APIs',
    file: 'packages/core/src/x.ts',
    code: "import { browser } from 'wxt/browser';\nexport const v = browser;\n",
    violates: true,
  },
  {
    name: 'core cannot access the chrome global',
    file: 'packages/core/src/x.ts',
    code: 'export const id = chrome.runtime.id;\n',
    violates: true,
  },
  {
    name: 'core cannot use Node APIs',
    file: 'packages/core/src/x.ts',
    code: "import { readFileSync } from 'node:fs';\nexport const r = readFileSync;\n",
    violates: true,
  },
  {
    name: 'core can import platform-independent libraries',
    file: 'packages/core/src/x.ts',
    code: "import { parse } from 'yaml';\nexport const p = parse;\n",
    violates: false,
  },
  {
    name: 'core/runtime cannot import modules',
    file: 'packages/core/src/runtime/x.ts',
    code: "import { helper } from './helper.ts';\nexport const h = helper;\n",
    violates: true,
  },
  {
    name: 'inject cannot depend on core',
    file: 'packages/inject/src/x.ts',
    code: "import { X_PROXYHELPER_VERSION } from '@proxyhelper/core';\nexport const v = X_PROXYHELPER_VERSION;\n",
    violates: true,
  },
  {
    name: 'UI code cannot call the platform layer directly',
    file: 'packages/extension/src/ui/x.ts',
    code: "import { runtimeTransport } from '../platform/shared/runtime-transport.ts';\nexport const t = runtimeTransport;\n",
    violates: true,
  },
  {
    name: 'UI code can reach background services via messaging',
    file: 'packages/extension/src/ui/x.ts',
    code: "import { rpc } from '../messaging/index.ts';\nexport const r = rpc;\n",
    violates: false,
  },
  {
    name: 'background services cannot import concrete adapters',
    file: 'packages/extension/src/background/x.ts',
    code: "import { getExtensionVersion } from '../platform/shared/manifest.ts';\nexport const g = getExtensionVersion;\n",
    violates: true,
  },
  {
    name: 'background services can depend on port interfaces',
    file: 'packages/extension/src/background/x.ts',
    code: "import type { MessageTransport } from '../platform/ports.ts';\nexport type T = MessageTransport;\n",
    violates: false,
  },
  {
    name: 'background services cannot access the browser global',
    file: 'packages/extension/src/background/x.ts',
    code: 'export const id = browser.runtime.id;\n',
    violates: true,
  },
  {
    name: 'platform adapters can use extension APIs',
    file: 'packages/extension/src/platform/shared/x.ts',
    code: "import { browser } from 'wxt/browser';\nexport const id = browser.runtime.id;\n",
    violates: false,
  },
  {
    name: 'platform adapters cannot import higher layers',
    file: 'packages/extension/src/platform/shared/x.ts',
    code: "import { rpc } from '../../messaging/index.ts';\nexport const r = rpc;\n",
    violates: true,
  },
];

describe('Package boundaries (eslint.config.js)', () => {
  // The first run loads every ESLint plugin, which can exceed the default timeout on a busy computer.
  beforeAll(() => boundaryErrors('packages/core/src/x.ts', ''), 60_000);

  it.each(cases)('$name', async ({ file, code, violates }) => {
    const errors = await boundaryErrors(file, code);
    if (violates) expect(errors.length).toBeGreaterThan(0);
    else expect(errors).toEqual([]);
  });
});
