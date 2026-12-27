/**
 * Use preset rules for proxy-only subscriptions or manually added proxies.
 * PROXY is the primary selection group.
 */
import { coreMessage } from '../i18n/messages.ts';
import { PRESET_AUTO_NAME } from './names.ts';
import type { MihomoConfig, ProxyBase } from '../model/types.ts';

export type PresetId = 'gfw' | 'cn';

export const PRIMARY_GROUP = 'PROXY';
export const AUTO_GROUP = PRESET_AUTO_NAME;

export const PRESETS: Record<PresetId, { name: string; description: string; rules: string[] }> = {
  gfw: {
    get name() {
      return coreMessage('Smart routing (GFW list)');
    },
    get description() {
      return coreMessage('Proxy only sites on the GFW list and connect directly to all others');
    },
    rules: [`GEOSITE,gfw,${PRIMARY_GROUP}`, 'MATCH,DIRECT'],
  },
  cn: {
    get name() {
      return coreMessage('Bypass mainland China');
    },
    get description() {
      return coreMessage(
        'Connect directly to mainland Chinese sites and local networks and proxy all other traffic',
      );
    },
    rules: [
      'GEOSITE,private,DIRECT',
      'GEOSITE,cn,DIRECT',
      'GEOIP,CN,DIRECT,no-resolve',
      `MATCH,${PRIMARY_GROUP}`,
    ],
  },
};

/** Replace the generated DIRECT placeholder once there are manual proxies to test. */
export function autoGroupMembers(members: string[], manual: string[]): string[] {
  return manual.length ? [...manual, ...members.filter((name) => name !== 'DIRECT')] : members;
}

export function isPresetId(value: unknown): value is PresetId {
  return value === 'gfw' || value === 'cn';
}

/** Build a config with a manual selector and a latency-based url-test group. */
export function buildPresetConfig(proxies: ProxyBase[], preset: PresetId): MihomoConfig {
  const names = proxies.map((p) => p.name);
  return {
    mode: 'rule',
    proxies,
    'proxy-groups': [
      { name: PRIMARY_GROUP, type: 'select', proxies: [AUTO_GROUP, ...names, 'DIRECT'] },
      {
        name: AUTO_GROUP,
        type: 'url-test',
        proxies: names.length ? names : ['DIRECT'],
        url: 'http://www.gstatic.com/generate_204',
        interval: 600,
        tolerance: 50,
      },
    ],
    rules: [...PRESETS[preset].rules],
  };
}
