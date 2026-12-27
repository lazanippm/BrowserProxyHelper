import { describe, expect, it } from 'vitest';
import type { MemberView } from '../messaging/index.ts';
import { byLatency } from './member-order.ts';

const node = (
  name: string,
  delay?: number | null,
  extra: Partial<MemberView> = {},
): MemberView => ({
  name,
  kind: 'proxy',
  usable: true,
  ...(delay === undefined ? {} : { delay }),
  ...extra,
});

describe('byLatency', () => {
  it('puts fast nodes first and keeps the profile order for the rest', () => {
    const members = [
      node('Auto', undefined, { kind: 'group' }),
      node('failed', null),
      node('new 1'),
      node('vmess', undefined, { usable: false }),
      node('slow', 900),
      node('DIRECT', undefined, { kind: 'builtin' }),
      node('fast', 40),
      node('new 2'),
      node('also fast', 40),
    ];
    const before = members.map((member) => member.name);
    expect(byLatency(members).map((member) => member.name)).toEqual([
      'Auto',
      'fast',
      'also fast',
      'slow',
      'new 1',
      'new 2',
      'failed',
      'vmess',
      'DIRECT',
    ]);
    expect(members.map((member) => member.name)).toEqual(before);
  });
});
