// Launch a browser with the extension for end-to-end tests and experiments in spikes/.
import { spawnSync } from 'node:child_process';
import { chromium, type BrowserContext, type Worker } from '@playwright/test';

/**
 * - `chromium` loads the extension into the Chromium bundled with Playwright using --load-extension in CI.
 * - `msedge` and `chrome` use locally installed stable browsers, which no longer accept --load-extension.
 *   Load the extension via CDP `Extensions.loadUnpacked` with --enable-unsafe-extension-debugging.
 */
export type ExtensionChannel = 'chromium' | 'msedge' | 'chrome';

export interface LaunchOptions {
  extensionDir: string;
  /** Other extensions to install afterwards, which gives them priority over shared browser settings. */
  companionDirs?: string[];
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
  const { extensionDir, companionDirs = [], channel, args = [], headless = true } = options;
  const { userDataDir = '' } = options;
  const dirs = [extensionDir, ...companionDirs];

  if (channel === 'chromium') {
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless,
      args: [
        `--disable-extensions-except=${dirs.join(',')}`,
        `--load-extension=${dirs.join(',')}`,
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
  const ids: string[] = [];
  for (const path of dirs) {
    const loaded = await cdp.send('Extensions.loadUnpacked' as never, { path } as never);
    ids.push((loaded as { id: string }).id);
  }
  await cdp.detach();
  return { context, extensionId: ids[0]! };
}

/**
 * Close a browser that used a temporary profile. Edge can take ten seconds to exit after it has closed
 * every page, so end its process instead. Use context.close() to keep a profile for a later launch.
 */
export async function discardBrowser(context: BrowserContext): Promise<void> {
  const cdp = await context.browser()?.newBrowserCDPSession();
  const info = await cdp?.send('SystemInfo.getProcessInfo');
  const pid = info?.processInfo.find((p) => p.type === 'browser')?.id;
  // On Windows, child processes outlive the browser process and would delay the exit again.
  if (pid && process.platform === 'win32') spawnSync('taskkill', ['/pid', `${pid}`, '/T', '/F']);
  else if (pid) process.kill(pid);
  // The context may notice that the browser is gone before this call reaches it.
  await context.close().catch(() => undefined);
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
  return context.waitForEvent('serviceworker', { predicate: matches, timeout: 30_000 });
}
