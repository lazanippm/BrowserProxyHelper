import { DEFAULT_BLACKHOLE } from '@proxyhelper/core';
import { describe, expect, it } from 'vitest';
import {
  diagnoseFailure,
  firstProxy,
  proxyKey,
  type FailureContext,
  type ProxyAuthRecord,
} from './diagnose.ts';

const NOW = 1_800_000_000_000;

function context(
  error: string,
  options: {
    pac?: string;
    via?: string[];
    rule?: string | null;
    credentials?: string[];
    auth?: Record<string, Partial<ProxyAuthRecord>>;
    preemptiveAuth?: boolean;
  } = {},
): FailureContext {
  return {
    preemptiveAuth: options.preemptiveAuth ?? false,
    error,
    time: NOW,
    route: {
      rule: options.rule ?? 'MATCH,PROXY',
      via: options.via ?? ['PROXY', 'node-1'],
      pac: options.pac ?? 'PROXY 10.0.0.1:8080',
    },
    hasCredentials: (key) => (options.credentials ?? []).includes(key),
    auth: (key) => {
      const record = options.auth?.[key];
      return record
        ? { challenges: 0, missing: 0, rejected: 0, updatedAt: NOW, ...record }
        : undefined;
    },
  };
}

describe('firstProxy / proxyKey', () => {
  it('normalizes the first proxy in the PAC result', () => {
    expect(firstProxy('PROXY A.example:80; DIRECT')).toEqual({
      scheme: 'PROXY',
      key: 'a.example:80',
    });
    expect(firstProxy('HTTPS [2001:db8::1]:443')).toEqual({
      scheme: 'HTTPS',
      key: '2001:db8::1:443',
    });
    expect(firstProxy('DIRECT')).toBeNull();
    expect(proxyKey('[::1]', '1080')).toBe('::1:1080');
  });
});

describe('diagnoseFailure', () => {
  it('omits hints for direct requests', () => {
    expect(diagnoseFailure(context('net::ERR_CONNECTION_RESET', { pac: 'DIRECT' }))).toBeNull();
  });

  it('identifies a REJECT sink as a rule block', () => {
    expect(
      diagnoseFailure(
        context('net::ERR_PROXY_CONNECTION_FAILED', {
          pac: DEFAULT_BLACKHOLE,
          rule: 'DOMAIN-SUFFIX,ads.example,REJECT',
          via: ['REJECT'],
        }),
      ),
    ).toEqual({ key: 'blocked', params: { rule: 'DOMAIN-SUFFIX,ads.example,REJECT' } });
  });

  it('detects a missing 407 challenge when a tunnel fails and credentials are available', () => {
    const hint = diagnoseFailure(
      context('net::ERR_TUNNEL_CONNECTION_FAILED', {
        credentials: ['10.0.0.1:8080'],
        auth: { '10.0.0.1:8080': { warmUpStatus: 403 } },
      }),
    );
    expect(hint).toEqual({
      key: 'auth-no-challenge',
      params: { node: 'node-1', proxy: '10.0.0.1:8080', status: '403' },
    });
    // Handle Firefox error codes the same way.
    expect(
      diagnoseFailure(context('NS_ERROR_PROXY_FORBIDDEN', { credentials: ['10.0.0.1:8080'] }))?.key,
    ).toBe('auth-no-challenge');
  });

  it('suggests checking credentials or IP restrictions for Firefox 403 errors and reports other tunnel errors as proxy refusals', () => {
    const firefox = { credentials: ['10.0.0.1:8080'], preemptiveAuth: true };
    expect(diagnoseFailure(context('NS_ERROR_PROXY_FORBIDDEN', firefox))).toEqual({
      key: 'auth-refused',
      params: { node: 'node-1', proxy: '10.0.0.1:8080' },
    });
    expect(diagnoseFailure(context('NS_ERROR_PROXY_BAD_GATEWAY', firefox))?.key).toBe(
      'tunnel-refused',
    );
    // A repeated 407 after submitting credentials still indicates a rejected password.
    expect(
      diagnoseFailure(
        context('NS_ERROR_PROXY_AUTHENTICATION_FAILED', {
          ...firefox,
          auth: { '10.0.0.1:8080': { challenges: 2, rejected: 1, lastRejectedAt: NOW - 1000 } },
        }),
      )?.key,
    ).toBe('auth-rejected');
  });

  it('reports a refused tunnel after a 407 challenge or when the proxy has no password', () => {
    expect(
      diagnoseFailure(
        context('net::ERR_TUNNEL_CONNECTION_FAILED', {
          credentials: ['10.0.0.1:8080'],
          auth: { '10.0.0.1:8080': { challenges: 2 } },
        }),
      )?.key,
    ).toBe('tunnel-refused');
    expect(diagnoseFailure(context('net::ERR_TUNNEL_CONNECTION_FAILED'))?.key).toBe(
      'tunnel-refused',
    );
  });

  it('considers only rejected or missing credentials within a minute of the failure', () => {
    const rejected = {
      '10.0.0.1:8080': { challenges: 2, rejected: 1, lastRejectedAt: NOW - 1000 },
    };
    const missing = { '10.0.0.1:8080': { challenges: 1, missing: 1, lastMissingAt: NOW - 1000 } };
    // The browser reports ERR_TUNNEL_CONNECTION_FAILED when the extension cancels authentication.
    for (const error of [
      'net::ERR_TUNNEL_CONNECTION_FAILED',
      'net::ERR_HTTP_RESPONSE_CODE_FAILURE',
    ]) {
      expect(
        diagnoseFailure(context(error, { credentials: ['10.0.0.1:8080'], auth: rejected }))?.key,
      ).toBe('auth-rejected');
      expect(diagnoseFailure(context(error, { auth: missing }))?.key).toBe('auth-missing');
    }
    // Ignore an old rejection if the password has since been corrected.
    expect(
      diagnoseFailure(
        context('net::ERR_TUNNEL_CONNECTION_FAILED', {
          credentials: ['10.0.0.1:8080'],
          auth: { '10.0.0.1:8080': { challenges: 3, rejected: 1, lastRejectedAt: NOW - 120_000 } },
        }),
      )?.key,
    ).toBe('tunnel-refused');
    expect(diagnoseFailure(context('net::ERR_HTTP_RESPONSE_CODE_FAILURE'))).toBeNull();
  });

  it('identifies other proxy errors', () => {
    const key = (error: string, pac?: string) => diagnoseFailure(context(error, { pac }))?.key;
    expect(key('net::ERR_PROXY_CONNECTION_FAILED')).toBe('proxy-unreachable');
    expect(key('NS_ERROR_PROXY_CONNECTION_REFUSED')).toBe('proxy-unreachable');
    expect(key('net::ERR_EMPTY_RESPONSE')).toBe('proxy-closed');
    expect(key('net::ERR_EMPTY_RESPONSE', 'SOCKS5 10.0.0.1:1080')).toBe('socks-failed');
    expect(key('net::ERR_SOCKS_CONNECTION_FAILED', 'SOCKS5 10.0.0.1:1080')).toBe('socks-failed');
    expect(key('net::ERR_PROXY_CERTIFICATE_INVALID', 'HTTPS 10.0.0.1:443')).toBe(
      'proxy-certificate',
    );
    expect(key('net::ERR_CONNECTION_TIMED_OUT')).toBe('proxy-timeout');
    expect(key('net::ERR_NAME_NOT_RESOLVED')).toBeUndefined();
  });

  it('falls back to the proxy address when the node name is unavailable, as in global mode', () => {
    expect(
      diagnoseFailure(context('net::ERR_PROXY_CONNECTION_FAILED', { via: ['GLOBAL', 'DIRECT'] }))
        ?.params.node,
    ).toBe('10.0.0.1:8080');
  });
});
