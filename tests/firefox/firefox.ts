// Control an installed Firefox over WebDriver BiDi. Playwright cannot load extensions into Firefox.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/** Set by packages/extension/wxt.config.ts. */
const EXTENSION_ID = '{376cd751-8161-4e83-ad9a-976059ba6d38}';
/** Firefox picks a random address for each installation, so fix it to open the extension's pages. */
const EXTENSION_UUID = '7c1f0c52-5d0e-4c0f-9a51-3f0f5d1c2b3a';

const PREFERENCES = {
  'extensions.webextensions.uuids': JSON.stringify({ [EXTENSION_ID]: EXTENSION_UUID }),
  // Resolve all domains to loopback, and let proxies handle it, so no traffic leaves the machine.
  'network.dns.forceResolve': '127.0.0.1',
  // Never inherit the machine's system proxy. Individual tests can supply a local HTTP proxy.
  'network.proxy.type': 0,
  'network.proxy.allow_hijacking_localhost': true,
  'network.captive-portal-service.enabled': false,
  'network.connectivity-service.enabled': false,
  'app.update.enabled': false,
  'browser.shell.checkDefaultBrowser': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  // Show JSON responses as text and keep the HTTP scheme of the test origin.
  'devtools.jsonview.enabled': false,
  'dom.security.https_first': false,
};

const LOCATIONS: Partial<Record<NodeJS.Platform, string>> = {
  win32: 'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
  darwin: '/Applications/Firefox.app/Contents/MacOS/firefox',
  linux: '/usr/bin/firefox',
};

interface Reply {
  id?: number;
  type?: string;
  error?: string;
  message?: string;
  result?: unknown;
}

interface Tree {
  contexts: Array<{ context: string; url: string }>;
}

export interface Firefox {
  newTab(): Promise<string>;
  goto(tab: string, url: string): Promise<void>;
  /** Evaluate an expression and return its JSON value. Promises are awaited. */
  evaluate<T>(tab: string, expression: string): Promise<T>;
  /** Click the center of the first element that matches. */
  click(tab: string, selector: string): Promise<void>;
  openExtensionPage(path: string): Promise<string>;
  /** Suspend the background as Firefox does after 30 idle seconds. */
  stopBackground(): Promise<void>;
  /** Withdraw the permission to access all websites, as users can in the add-on manager. */
  revokeSiteAccess(): Promise<void>;
  /** Allow the extension in private windows, as users can in the add-on manager. This restarts it. */
  allowPrivateWindows(): Promise<void>;
  /** Load a page in a new private window. */
  openPrivateWindow(url: string): Promise<void>;
  /** Accept the permission prompt that Firefox shows next to the address bar. */
  acceptPrompt(): Promise<void>;
  close(): Promise<void>;
}

export async function launchFirefox(extensionDir: string, httpProxyPort = 0): Promise<Firefox> {
  const binary = process.env.FIREFOX_BIN ?? LOCATIONS[process.platform];
  if (!binary || !existsSync(binary))
    throw new Error('Firefox not found. Set FIREFOX_BIN to its executable.');
  const profile = mkdtempSync(join(tmpdir(), 'proxyhelper-firefox-'));
  const preferences = httpProxyPort
    ? {
        ...PREFERENCES,
        'network.proxy.type': 1,
        'network.proxy.http': '127.0.0.1',
        'network.proxy.http_port': httpProxyPort,
        'network.proxy.no_proxies_on': '',
      }
    : PREFERENCES;
  writeFileSync(
    join(profile, 'user.js'),
    Object.entries(preferences)
      .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`)
      .join('\n'),
  );
  const child = spawn(
    binary,
    ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', '0'],
    // System access lets the tests reach browser windows, add-on permissions and prompts.
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
    },
  );
  const close = async () => {
    // On Windows, child processes outlive the browser process and would lock the profile.
    if (process.platform === 'win32')
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    else child.kill('SIGKILL');
    await delay(500);
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch {
      // The system cleans its temporary directory if a file is still locked.
    }
  };

  try {
    const send = await connect(await remoteUrl(child));
    // Trust the self-signed certificate of the test proxy.
    await send('session.new', { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
    await send('webExtension.install', { extensionData: { type: 'path', path: extensionDir } });
    return { ...control(send), close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Firefox prints the address of its remote control server once it listens. */
function remoteUrl(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    let output = '';
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      const match = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(output);
      if (match) resolve(`${match[1]}/session`);
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.on('error', reject);
    child.on('exit', (code) => reject(new Error(`Firefox exited with code ${code}. ${output}`)));
  });
}

type Send = <T = unknown>(method: string, params: object) => Promise<T>;

async function connect(url: string): Promise<Send> {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve);
    socket.addEventListener('error', () => reject(new Error(`Cannot connect to ${url}`)));
  });
  let id = 0;
  const pending = new Map<number, (reply: Reply) => void>();
  socket.addEventListener('message', (event) => {
    const reply = JSON.parse(String(event.data)) as Reply;
    if (reply.id !== undefined) pending.get(reply.id)?.(reply);
  });
  return <T>(method: string, params: object) =>
    new Promise<T>((resolve, reject) => {
      const current = ++id;
      // A stuck navigation is the main symptom of requests the extension never answers.
      const timer = setTimeout(() => {
        pending.delete(current);
        reject(new Error(`${method} did not finish: ${JSON.stringify(params)}`));
      }, 10_000);
      pending.set(current, (reply) => {
        clearTimeout(timer);
        pending.delete(current);
        if (reply.type === 'error')
          reject(new Error(`${method}: ${reply.error} ${reply.message ?? ''}`));
        else resolve(reply.result as T);
      });
      socket.send(JSON.stringify({ id: current, method, params }));
    });
}

function control(send: Send): Omit<Firefox, 'close'> {
  const evaluate = async <T>(tab: string, expression: string): Promise<T> => {
    const reply = await send<{
      type: string;
      result: { value: string };
      exceptionDetails?: { text: string };
    }>('script.evaluate', {
      expression: `(async () => JSON.stringify(await (${expression})) ?? 'null')()`,
      target: { context: tab },
      awaitPromise: true,
      // Pages may open popups only after input from the user.
      userActivation: true,
    });
    if (reply.type === 'exception') throw new Error(reply.exceptionDetails?.text);
    return JSON.parse(reply.result.value) as T;
  };

  /** Run code in the browser window, which has access to Firefox internals. */
  const inBrowser = async <T>(expression: string): Promise<T> => {
    const tree = await send<Tree>('browsingContext.getTree', {
      'moz:scope': 'chrome',
      maxDepth: 0,
    });
    return evaluate<T>(tree.contexts[0]!.context, expression);
  };

  const poll = async <T>(what: string, read: () => Promise<T | undefined | null | false>) => {
    for (let attempt = 0; attempt < 50; attempt++) {
      const value = await read();
      if (value) return value;
      await delay(100);
    }
    throw new Error(`${what} did not appear`);
  };

  const policy = `WebExtensionPolicy.getByID(${JSON.stringify(EXTENSION_ID)})`;

  return {
    evaluate,
    async newTab() {
      const tab = await send<{ context: string }>('browsingContext.create', { type: 'tab' });
      return tab.context;
    },
    async goto(tab, url) {
      await send('browsingContext.navigate', { context: tab, url, wait: 'complete' });
    },
    async click(tab, selector) {
      const [x, y] = await poll(selector, () =>
        evaluate<[number, number] | null>(
          tab,
          `(() => {
            const box = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
            return box ? [box.x + box.width / 2, box.y + box.height / 2].map(Math.round) : null;
          })()`,
        ),
      );
      await send('input.performActions', {
        context: tab,
        actions: [
          {
            type: 'pointer',
            id: 'mouse',
            actions: [
              { type: 'pointerMove', x, y },
              { type: 'pointerDown', button: 0 },
              { type: 'pointerUp', button: 0 },
            ],
          },
        ],
      });
    },
    async openExtensionPage(path) {
      // Web content may not open these pages, so ask the browser window.
      const url = `moz-extension://${EXTENSION_UUID}/${path}`;
      await inBrowser(`(gBrowser.selectedTab = gBrowser.addTab(${JSON.stringify(url)}, {
        triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
      }), true)`);
      return poll(url, async () => {
        const tree = await send<Tree>('browsingContext.getTree', {});
        return tree.contexts.find((tab) => tab.url === url)?.context;
      });
    },
    async stopBackground() {
      await inBrowser(`${policy}.extension.terminateBackground({
        ignoreDevToolsAttached: true,
        disableResetIdleForTest: true,
      }).then(() => true)`);
    },
    async revokeSiteAccess() {
      await inBrowser(`ChromeUtils.importESModule(
        'resource://gre/modules/ExtensionPermissions.sys.mjs',
      ).ExtensionPermissions.remove(
        ${JSON.stringify(EXTENSION_ID)},
        { permissions: [], origins: ['<all_urls>'] },
        ${policy}.extension,
      ).then(() => true)`);
    },
    async allowPrivateWindows() {
      await inBrowser(`(async () => {
        const { ExtensionPermissions } = ChromeUtils.importESModule(
          'resource://gre/modules/ExtensionPermissions.sys.mjs',
        );
        const { AddonManager } = ChromeUtils.importESModule(
          'resource://gre/modules/AddonManager.sys.mjs',
        );
        const id = ${JSON.stringify(EXTENSION_ID)};
        const permissions = ['internal:privateBrowsingAllowed'];
        await ExtensionPermissions.add(id, { permissions, origins: [] }, ${policy}.extension);
        await (await AddonManager.getAddonByID(id)).reload();
        return true;
      })()`);
    },
    async openPrivateWindow(url) {
      await inBrowser(`(async () => {
        const opened = OpenBrowserWindow({ private: true });
        await new Promise((resolve) =>
          Services.obs.addObserver(function ready(subject, topic) {
            if (subject !== opened) return;
            Services.obs.removeObserver(ready, topic);
            resolve();
          }, 'browser-delayed-startup-finished'),
        );
        opened.gBrowser.selectedBrowser.fixupAndLoadURIString(${JSON.stringify(url)}, {
          triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
        });
        return true;
      })()`);
    },
    async acceptPrompt() {
      await poll('The permission prompt', () =>
        inBrowser<boolean>(`(() => {
          const button = PopupNotifications.panel.firstElementChild?.button;
          button?.click();
          return !!button;
        })()`),
      );
    },
  };
}
