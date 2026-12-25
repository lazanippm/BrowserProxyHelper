// S5 covers HTTP and HTTPS Basic proxy authentication via onAuthRequired and asyncBlocking,
// retry limits for invalid credentials, SOCKS5 password support and remote DNS resolution.
import { CREDENTIALS, PORTS } from '../tests/e2e/servers/index.ts';
import { buildPac, type SpikeEnv } from './lib.ts';

interface FetchResult {
  ok: boolean;
  status?: number;
  ms: number;
  route?: string | null;
  error?: string;
}

const url = (host: string, i = 0) => `http://${host}:${PORTS.origin}/echo?i=${i}`;

export async function run(env: SpikeEnv) {
  const { net } = env;
  await env.call(
    'setPac',
    buildPac({
      hosts: {
        'auth-http.test': `PROXY 127.0.0.1:${PORTS.httpAuth}`,
        'auth-https.test': `HTTPS 127.0.0.1:${PORTS.httpsAuth}`,
        'auth-wrong.test': `PROXY 127.0.0.1:${PORTS.httpWrong}`,
        'socks.test': `SOCKS5 127.0.0.1:${PORTS.socks}`,
        'socks-auth.test': `SOCKS5 127.0.0.1:${PORTS.socksAuth}`,
      },
      hit: 'DIRECT',
      miss: 'DIRECT',
    }),
  );
  await env.call('setCredentials', {
    [`127.0.0.1:${PORTS.httpAuth}`]: CREDENTIALS,
    [`127.0.0.1:${PORTS.httpsAuth}`]: CREDENTIALS,
    [`127.0.0.1:${PORTS.httpWrong}`]: { username: CREDENTIALS.username, password: 'WRONG' },
  });
  await env.call('takeAuthLog');
  const log = async () =>
    (
      await env.call<Array<{ action: string; challenger: string; tabId: number }>>('takeAuthLog')
    ).map((e) => `${e.action}@${e.challenger}(tab ${e.tabId})`);

  const result: Record<string, unknown> = {};

  const swHttp = await env.call<FetchResult>('timedFetch', url('auth-http.test'));
  result.httpProxyFromServiceWorker = {
    status: swHttp.status,
    route: swHttp.route,
    auth: await log(),
  };

  const page = await env.newPage();
  const goto = async (target: string) => {
    try {
      const response = await page.goto(target);
      const body = (await page.textContent('body')) ?? '';
      return { status: response?.status(), route: (JSON.parse(body) as { route?: string }).route };
    } catch (error) {
      return { error: String(error).split('\n')[0] };
    }
  };
  result.httpsProxyFromTab = { ...(await goto(url('auth-https.test', 1))), auth: await log() };
  result.httpsProxySecondNavigation = {
    ...(await goto(url('auth-https.test', 2))),
    auth: await log(),
  };
  await page.close();

  const wrong = await env.call<FetchResult>('timedFetch', url('auth-wrong.test'), {}, 8_000);
  result.wrongCredentials = {
    ok: wrong.ok,
    status: wrong.status,
    ms: Math.round(wrong.ms),
    error: wrong.error,
    auth: await log(),
    proxyChallenges: net.httpWrong.stats.challenges,
    proxyBadCredentials: net.httpWrong.stats.badCredentials,
  };

  const socks = await env.call<FetchResult>('timedFetch', url('socks.test'));
  result.socks5NoAuth = {
    route: socks.route,
    error: socks.error,
    addressTypes: net.socks.stats.addressTypes,
    offeredMethods: net.socks.stats.offeredMethods,
  };

  const socksAuth = await env.call<FetchResult>('timedFetch', url('socks-auth.test'), {}, 8_000);
  result.socks5WithAuth = {
    ok: socksAuth.ok,
    route: socksAuth.route,
    error: socksAuth.error,
    offeredMethods: net.socksAuth.stats.offeredMethods,
    rejectedNoMethod: net.socksAuth.stats.rejectedNoMethod,
    auth: await log(),
  };
  return result;
}
