// S3 checks whether prebuilt value files and dynamic registration let the MAIN world read the config synchronously before page scripts run.
import { PORTS } from '../tests/e2e/servers/index.ts';
import { buildPac, type SpikeEnv } from './lib.ts';

const ORIGIN = `http://site.test:${PORTS.origin}`;
const OTHER = `http://other.test:${PORTS.origin}`;

const report = (name: string) =>
  `parent.postMessage({kind:'ph',name:'${name}',tz:Intl.DateTimeFormat().resolvedOptions().timeZone,lang:navigator.language},'*')`;

const PAGES: Record<string, { body: string; headers?: Record<string, string>; type?: string }> = {
  '/s3/basic.html': {
    body: `<!doctype html><html><head><script>
window.__r = {
  tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  lang: navigator.language,
  langs: navigator.languages.join(','),
  tempGlobalVisible: ('__ph_cfg' in window),
  languageIsGetter: typeof Object.getOwnPropertyDescriptor(Navigator.prototype, 'language').get === 'function'
};
</script></head><body>basic</body></html>`,
  },
  '/s3/frames.html': {
    body: `<!doctype html><html><head><script>
window.__r = { top: Intl.DateTimeFormat().resolvedOptions().timeZone, frames: {} };
addEventListener('message', function (e) { if (e.data && e.data.kind === 'ph') window.__r.frames[e.data.name] = e.data.tz; });
</script></head><body>
<iframe srcdoc="<script>${report('srcdoc')}</script>"></iframe>
<iframe sandbox="allow-scripts" srcdoc="<script>${report('sandboxed-srcdoc')}</script>"></iframe>
<iframe src="${OTHER}/s3/child.html"></iframe>
<iframe src="data:text/html,<script>${report('data-url')}</script>"></iframe>
<script>
var f = document.createElement('iframe');
document.body.appendChild(f);
window.__r.frames['about-blank-sync'] = f.contentWindow.Intl.DateTimeFormat().resolvedOptions().timeZone;
var blob = new Blob(["<script>${report('blob-url')}<\\/script>"], { type: 'text/html' });
var b = document.createElement('iframe');
b.src = URL.createObjectURL(blob);
document.body.appendChild(b);
var w = new Worker(URL.createObjectURL(new Blob(["postMessage(Intl.DateTimeFormat().resolvedOptions().timeZone)"], { type: 'text/javascript' })));
w.onmessage = function (e) { window.__r.frames['dedicated-worker'] = e.data; };
</script></body></html>`,
  },
  '/s3/child.html': { body: `<!doctype html><script>${report('cross-origin')}</script>` },
  '/s3/csp.html': {
    body: `<!doctype html><html><head><script src="/s3/csp.js"></script></head><body>csp</body></html>`,
    headers: { 'content-security-policy': "script-src 'self'" },
  },
  '/s3/csp.js': {
    body: `window.__r = { tz: Intl.DateTimeFormat().resolvedOptions().timeZone, lang: navigator.language };`,
    type: 'text/javascript',
  },
};

const FILES_TOKYO = [
  'inject/boot.js',
  'v/tz/Asia__Tokyo.js',
  'v/lang/ja-JP.js',
  'v/lang/ja.js',
  'inject/apply.js',
];
const FILES_NEW_YORK = [
  'inject/boot.js',
  'v/tz/America__New_York.js',
  'v/lang/en-US.js',
  'v/lang/en.js',
  'inject/apply.js',
];

export async function run(env: SpikeEnv) {
  for (const [path, page] of Object.entries(PAGES)) {
    env.net.origin.pages.set(path, {
      body: page.body,
      headers: page.headers,
      contentType: page.type,
    });
  }
  await env.call('setPac', buildPac({ hit: 'DIRECT', miss: 'DIRECT' }));
  await env.call('registerMain', FILES_TOKYO);

  const page = await env.newPage();
  const read = async (url: string, waitMs = 0) => {
    await page.goto(url);
    if (waitMs) await page.waitForTimeout(waitMs);
    return page.evaluate(() => (window as unknown as { __r?: unknown }).__r ?? null);
  };

  const result: Record<string, unknown> = {};
  result.basic = await read(`${ORIGIN}/s3/basic.html`);
  result.frames = await read(`${ORIGIN}/s3/frames.html`, 1_500);
  result.csp = await read(`${ORIGIN}/s3/csp.html`);

  // After an identity update, new navigations should use the new values.
  await env.call('updateMain', FILES_NEW_YORK);
  result.afterUpdate = await read(`${ORIGIN}/s3/basic.html`);

  await env.call('unregisterMain');
  result.afterUnregister = await read(`${ORIGIN}/s3/basic.html`);
  await page.close();
  return result;
}
