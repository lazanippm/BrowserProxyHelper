import {
  compileRouting,
  resolveConfig,
  type MihomoConfig,
  type Mode,
  type Platform,
} from '@proxyhelper/core';
import { describe, expect, it, vi } from 'vitest';
import type { PlatformPorts } from '../platform/ports.ts';
import type { Store } from '../storage/store.ts';
import type { Engine, EngineState } from './engine.ts';
import { HealthService } from './health.ts';
import { chooseLogins, proxiesInUse, restrictProbes } from './logins.ts';
import type { ProxyAuthTracker } from './proxy-auth.ts';

const key = 'gate.example:7000';
const gateway = { type: 'http', server: 'gate.example', port: 7000 };
const anonymous = { ...gateway, name: 'Anonymous' };
const saved = { ...gateway, name: 'Saved', username: 'example', password: 'fictional' };
const other = { ...saved, name: 'Other', username: 'alternate' };
const primary = { ...gateway, name: 'Primary', server: 'first.example' };

function setup(
  config: MihomoConfig,
  mode: Mode = 'rule',
  platform: Platform = 'firefox',
  maxChain = 4,
) {
  const { value: effective } = resolveConfig({ config, platform });
  const compiled = compileRouting({
    config: effective,
    mode,
    state: { selected: {}, health: {} },
    ruleSets: {},
    maxChain,
  });
  const inUse = proxiesInUse(mode, effective, compiled.meta);
  const logins = chooseLogins(effective, inUse, platform);
  restrictProbes(compiled, logins.unavailable);
  return { effective, compiled, inUse, ...logins };
}

describe('Gateway login selection', () => {
  it.each(['http', 'socks5'])(
    'reserves an anonymous HTTP exit against an inactive %s login',
    (type) => {
      const { credentials, compiled } = setup({
        proxies: [{ ...saved, type }, anonymous],
        rules: ['MATCH,Anonymous'],
      });
      expect(credentials.has(key)).toBe(false);
      expect(compiled.meta.probeTokens.Anonymous).toBeDefined();
      expect(compiled.meta.probeTokens.Saved).toBeUndefined();
      expect(Object.keys(compiled.table.probe)).toHaveLength(1);
    },
  );

  it('keeps an anonymous rule free of credentials even when the main exit signs in', () => {
    const { credentials, conflicts } = setup(
      {
        proxies: [saved, anonymous],
        'proxy-groups': [{ name: 'PROXY', type: 'select', proxies: ['Saved'] }],
        rules: ['DOMAIN,anonymous.test,Anonymous', 'MATCH,PROXY'],
      },
      'rule',
      'chromium',
    );
    expect(credentials.size).toBe(0);
    expect(conflicts).toEqual([{ proxy: 'Saved', owner: 'Anonymous', withheld: true }]);
  });

  it('does not transfer credentials across protocols sharing an active endpoint', () => {
    const { credentials, unavailable } = setup({
      proxies: [saved, { ...other, type: 'socks5' }],
      rules: ['DOMAIN,one.test,Saved', 'MATCH,Other'],
    });
    expect(credentials.size).toBe(0);
    expect(unavailable).toEqual(new Set(['Saved', 'Other']));
  });

  it.each(['fallback', 'url-test', 'load-balance'])(
    'uses the resolved nested exit of a %s group',
    (type) => {
      const { inUse, credentials, conflicts } = setup({
        proxies: [other, primary, saved],
        'proxy-groups': [
          { name: 'PROXY', type, proxies: ['Primary', 'Inner'] },
          { name: 'Inner', type: 'select', proxies: ['Saved', 'Other'] },
        ],
        rules: ['MATCH,PROXY'],
      });
      expect(inUse).toEqual(['Primary', 'Saved']);
      expect(credentials.get(key)?.username).toBe(saved.username);
      expect(conflicts).toEqual([]);
    },
  );

  it('respects both the global selection and the compiled failover limit', () => {
    const config = {
      proxies: [other, primary, saved],
      'proxy-groups': [{ name: 'GLOBAL', type: 'fallback', proxies: ['Primary', 'Saved'] }],
      rules: ['MATCH,Other'],
    };
    expect(setup(config, 'global').credentials.get(key)?.username).toBe(saved.username);
    expect(setup(config, 'global', 'firefox', 1).inUse).toEqual(['Primary']);
    expect(setup(config, 'rule').inUse).toEqual(['Other']);
  });
});

describe('Account-specific probes', () => {
  function service(cached = false) {
    const config = {
      proxies: [saved, other],
      'proxy-groups': [{ name: 'PROXY', type: 'select', proxies: ['Saved', 'Other'] }],
      rules: ['MATCH,PROXY'],
    };
    const { effective, compiled, credentials } = setup(config, 'rule', 'chromium');
    const state = {
      effective,
      compiled,
      credentials,
      settings: { enabled: true },
      profileKey: 'example',
    } as EngineState;
    const probe = vi.fn(() => Promise.resolve({ ok: true, status: 204, ms: 12 }));
    const mergeHealth = vi.fn();
    const ports = {
      platform: 'chromium',
      http: { probe },
      now: () => 123,
    } as unknown as PlatformPorts;
    const engine = { state: () => Promise.resolve(state), request: vi.fn() } as unknown as Engine;
    const store = { mergeHealth, getHealth: () => Promise.resolve({}) } as unknown as Store;
    const tracker = { keepsOtherLogin: () => cached } as unknown as ProxyAuthTracker;
    return { health: new HealthService(ports, store, engine, tracker), probe, mergeHealth };
  }

  it('probes only the selected account in a group and declines an individual test for the other', async () => {
    const { health, probe, mergeHealth } = service();
    await expect(health.testGroup('PROXY', 'Other')).rejects.toThrow('Other');
    expect(probe).not.toHaveBeenCalled();
    await health.testGroup('PROXY');
    expect(probe).toHaveBeenCalledTimes(1);
    expect(mergeHealth).toHaveBeenCalledWith('example', {
      Saved: { alive: true, delay: 12, testedAt: 123 },
    });
  });

  it('ignores a Chromium response that would use another cached login', async () => {
    const { health, probe } = service(true);
    await expect(health.testGroup('PROXY', 'Saved')).rejects.toThrow('Saved');
    expect(probe).not.toHaveBeenCalled();
  });
});
