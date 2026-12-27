import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, type BrowserContext, type Page, type Worker } from '@playwright/test';
import {
  discardBrowser,
  findServiceWorker,
  launchWithExtension,
  type ExtensionChannel,
  type LaunchedExtension,
} from './launch.ts';
import { startTestNetwork, TEST_BROWSER_ARGS, type TestNetwork } from './servers/index.ts';

export const EXTENSION_DIR = fileURLToPath(
  new URL('../../packages/extension/.output/chrome-mv3', import.meta.url),
);

/** Send RPCs from an extension page over the same messaging channel as the UI. */
export type RpcCaller = <T = unknown>(method: string, params?: unknown) => Promise<T>;

interface ExtensionFixtures {
  /** Install more extensions next to ProxyHelper. */
  companionDirs: string[];
  launched: LaunchedExtension;
  context: BrowserContext;
  extensionId: string;
  serviceWorker: Worker;
  extensionPage: Page;
  rpc: RpcCaller;
}

interface WorkerFixtures {
  /** Set by the project in playwright.config.ts. */
  extensionChannel: ExtensionChannel;
  /** Start the local origin and test proxies on demand. */
  network: TestNetwork;
}

export const test = base.extend<ExtensionFixtures, WorkerFixtures>({
  extensionChannel: ['chromium', { option: true, scope: 'worker' }],

  network: [
    // eslint-disable-next-line no-empty-pattern -- Playwright fixtures require a destructured argument.
    async ({}, use) => {
      const network = await startTestNetwork({ certDir: join(tmpdir(), 'proxyhelper-e2e-certs') });
      await use(network);
      await network.close();
    },
    { scope: 'worker', auto: true },
  ],

  companionDirs: [[], { option: true }],

  launched: async ({ extensionChannel, companionDirs }, use) => {
    if (!existsSync(EXTENSION_DIR)) {
      throw new Error(`Extension build missing at ${EXTENSION_DIR}. Run pnpm build first.`);
    }
    const launched = await launchWithExtension({
      extensionDir: EXTENSION_DIR,
      companionDirs,
      channel: extensionChannel,
      // Disabled extensions should restore a predictable browser default on every host.
      args: [...TEST_BROWSER_ARGS, '--no-proxy-server'],
    });
    await use(launched);
    await discardBrowser(launched.context);
  },
  context: async ({ launched }, use) => use(launched.context),
  extensionId: async ({ launched }, use) => use(launched.extensionId),
  serviceWorker: async ({ launched }, use) =>
    use(await findServiceWorker(launched.context, launched.extensionId)),

  extensionPage: async ({ context, extensionId, serviceWorker: _ }, use) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html#about`);
    await use(page);
    await page.close();
  },

  rpc: async ({ extensionPage }, use) => {
    const call: RpcCaller = async <T>(method: string, params?: unknown) => {
      type Response = { ok: true; result: T } | { ok: false; error: { message: string } };
      const response = await extensionPage.evaluate<Response, readonly [string, unknown]>(
        ([m, p]) => chrome.runtime.sendMessage({ kind: 'ph-rpc', method: m, params: p }),
        [method, params] as const,
      );
      if (!response.ok) throw new Error(`${method}: ${response.error.message}`);
      return response.result;
    };
    await use(call);
  },
});

export const expect = test.expect;
