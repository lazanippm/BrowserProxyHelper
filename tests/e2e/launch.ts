// Launch a browser with the extension for end-to-end tests and experiments in spikes/.
import { chromium, type BrowserContext, type Worker } from '@playwright/test';

/**
 * - `chromium` loads the extension into the Chromium bundled with Playwright using --load-extension in CI.
 * - `msedge` and `chrome` use locally installed stable browsers, which no longer accept --load-extension.
 *   Load the extension via CDP `Extensions.loadUnpacked` with --enable-unsafe-extension-debugging.
 */
export type ExtensionChannel = 'chromium' | 'msedge' | 'chrome';

export interface LaunchOptions {
  extensionDir: string;
  channel: ExtensionChannel;
  /** An empty string selects a temporary directory that is deleted when the browser closes. */
  userDataDir?: string;
  args?: string[];
  headless?: boolean;
}

export interface LaunchedExtension {
  context: BrowserContext;
  extensionId: string;
}

export async function launchWithExtension(options: LaunchOptions): Promise<LaunchedExtension> {
  const { extensionDir, channel, userDataDir = '', args = [], headless = true } = options;

  if (channel === 'chromium') {
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless,
      args: [
        `--disable-extensions-except=${extensionDir}`,
        `--load-extension=${extensionDir}`,
        ...args,
      ],
    });
    const worker = await findServiceWorker(context);
    return { context, extensionId: new URL(worker.url()).host };
  }

  const context = await chromium.launchPersistentContext(userDataDir, {
    channel,
    headless,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', ...args],
  });
  const browser = context.browser();
  if (!browser) throw new Error('Cannot load the extension over CDP without a Browser object');
  const cdp = await browser.newBrowserCDPSession();
  const { id } = (await cdp.send(
    'Extensions.loadUnpacked' as never,
    {
      path: extensionDir,
    } as never,
  )) as { id: string };
  await cdp.detach();
  return { context, extensionId: id };
}

/** Find the background service worker and wait for it to start if necessary. */
export async function findServiceWorker(
  context: BrowserContext,
  extensionId?: string,
): Promise<Worker> {
  const matches = (w: Worker) =>
    w.url().startsWith('chrome-extension://') &&
    (!extensionId || new URL(w.url()).host === extensionId);
  const existing = context.serviceWorkers().find(matches);
  if (existing) return existing;
  return context.waitForEvent('serviceworker', { predicate: matches, timeout: 15_000 });
}
