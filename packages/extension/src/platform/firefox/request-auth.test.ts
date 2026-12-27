import { describe, expect, it, vi } from 'vitest';
import { createRequestAuth } from './request-auth.ts';

const proxy = { type: 'http', host: 'proxy.example', port: 8080 } as const;
const login = { username: 'demo', password: 'example' };
const headers = {
  requestId: 'one',
  proxyInfo: proxy,
  requestHeaders: [{ name: 'Proxy-Authorization', value: 'Browser login' }],
};
const challenge = { requestId: 'one', isProxy: true, challenger: proxy };

function setup() {
  const auth = createRequestAuth();
  const resolve = vi.fn(() => Promise.resolve(login));
  auth.setCredentials(new Map([['proxy.example:8080', login]]));
  auth.setResolver(resolve);
  return { auth, resolve };
}

describe('Firefox request authentication', () => {
  it('leaves the browser login and challenges alone unless this request uses our proxy', async () => {
    const { auth, resolve } = setup();
    auth.track('other', [proxy]);
    expect(auth.headers(headers)).toBeUndefined();
    expect(await auth.challenge(challenge)).toEqual({});
    auth.track('one', [{ ...proxy, port: 9000 }]);
    expect(auth.headers(headers)).toBeUndefined();
    expect(await auth.challenge(challenge)).toEqual({});
    auth.track('one', [{ type: 'direct' }]);
    expect(auth.headers(headers)).toBeUndefined();
    expect(await auth.challenge(challenge)).toEqual({});
    expect(resolve).not.toHaveBeenCalled();
  });

  it('handles the selected failover endpoint and cancels a repeated 407 only while owned', async () => {
    const { auth } = setup();
    auth.track('one', [{ ...proxy, port: 9000 }, proxy, { type: 'direct' }]);
    expect(auth.headers(headers)?.requestHeaders[0]?.value).toMatch(/^Basic /);
    expect(auth.headers({ ...headers, proxyInfo: null })).toEqual({ requestHeaders: [] });
    expect(await auth.challenge(challenge)).toEqual({ authCredentials: login });
    expect(await auth.challenge(challenge)).toEqual({ cancel: true });
    auth.clear(headers);
    expect(auth.headers(headers)).toBeUndefined();
    expect(await auth.challenge(challenge)).toEqual({});
  });

  it('discards a pending login when the driver releases control', async () => {
    const { auth } = setup();
    auth.track('one', [proxy]);
    const pending = auth.challenge(challenge);
    auth.release();
    expect(await pending).toEqual({});
    expect(auth.headers(headers)).toBeUndefined();
    expect(await auth.challenge(challenge)).toEqual({});
  });
});
