// Expose experiment helpers on globalThis.ph for Playwright to call via serviceWorker.evaluate.

// Extension API calls reset the idle timer so the service worker stays alive during experiments.
setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);

// S5 registers the proxy authentication handler synchronously at the top level.
const credentials = new Map(); // "host:port" → { username, password }
const authLog = [];
const pendingAuth = new Set();

chrome.webRequest.onAuthRequired.addListener(
  (details, callback) => {
    const challenger = `${details.challenger.host}:${details.challenger.port}`;
    const entry = {
      time: Date.now(),
      requestId: details.requestId,
      isProxy: details.isProxy,
      challenger,
      url: details.url,
      tabId: details.tabId,
    };
    if (!details.isProxy) {
      authLog.push({ ...entry, action: 'ignore-non-proxy' });
      return callback({});
    }
    if (pendingAuth.has(details.requestId)) {
      // A second challenge for the same request indicates bad credentials. Cancel to prevent a retry loop.
      authLog.push({ ...entry, action: 'cancel-loop' });
      return callback({ cancel: true });
    }
    const credential = credentials.get(challenger);
    if (!credential) {
      authLog.push({ ...entry, action: 'no-credentials' });
      return callback({ cancel: true });
    }
    pendingAuth.add(details.requestId);
    authLog.push({ ...entry, action: 'provide' });
    callback({ authCredentials: credential });
  },
  { urls: ['<all_urls>'] },
  ['asyncBlocking'],
);
const clearPending = (details) => pendingAuth.delete(details.requestId);
chrome.webRequest.onCompleted.addListener(clearPending, { urls: ['<all_urls>'] });
chrome.webRequest.onErrorOccurred.addListener(clearPending, { urls: ['<all_urls>'] });

globalThis.ph = {
  id: chrome.runtime.id,

  async setPac(data) {
    const t0 = performance.now();
    await chrome.proxy.settings.set({
      value: { mode: 'pac_script', pacScript: { data, mandatory: true } },
      scope: 'regular',
    });
    return performance.now() - t0;
  },
  async clearProxy() {
    await chrome.proxy.settings.clear({ scope: 'regular' });
  },
  async proxySummary() {
    const s = await chrome.proxy.settings.get({});
    return {
      levelOfControl: s.levelOfControl,
      mode: s.value?.mode,
      pacLength: s.value?.pacScript?.data?.length ?? 0,
    };
  },

  setCredentials(map) {
    credentials.clear();
    for (const [key, value] of Object.entries(map)) credentials.set(key, value);
    pendingAuth.clear();
  },
  takeAuthLog() {
    return authLog.splice(0);
  },

  async timedFetch(url, init = {}, timeoutMs = 10_000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const t0 = performance.now();
    try {
      const response = await fetch(url, { cache: 'no-store', ...init, signal: controller.signal });
      const body = await response.text();
      return {
        ok: true,
        status: response.status,
        ms: performance.now() - t0,
        route: response.headers.get('x-ph-route'),
        body,
      };
    } catch (error) {
      return { ok: false, ms: performance.now() - t0, error: String(error) };
    } finally {
      clearTimeout(timer);
    }
  },

  async registerMain(files, id = 'ph-main') {
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
    if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [id] });
    await chrome.scripting.registerContentScripts([
      {
        id,
        js: files,
        world: 'MAIN',
        runAt: 'document_start',
        allFrames: true,
        matchOriginAsFallback: true,
        matches: ['<all_urls>'],
        persistAcrossSessions: false,
      },
    ]);
  },
  async updateMain(files, id = 'ph-main') {
    await chrome.scripting.updateContentScripts([{ id, js: files }]);
  },
  async unregisterMain() {
    await chrome.scripting.unregisterContentScripts();
  },

  async setDynamicRules(rules) {
    const old = await chrome.declarativeNetRequest.getDynamicRules();
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: old.map((r) => r.id),
      addRules: rules,
    });
  },
  // Only session rules can use a tabIds condition.
  async setSessionRules(rules) {
    const old = await chrome.declarativeNetRequest.getSessionRules();
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: old.map((r) => r.id),
      addRules: rules,
    });
  },
};
