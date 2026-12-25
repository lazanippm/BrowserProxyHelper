import {
  AUTO_GROUP,
  buildPresetConfig,
  compileRouting,
  PRIMARY_GROUP,
  resolveConfig,
} from '@proxyhelper/core';
import { expect, it } from 'vitest';
import { groupViews } from './views.ts';

it('localizes the generated group and its member label without changing routing keys or user names', () => {
  const config = buildPresetConfig([], 'gfw');
  const effective = resolveConfig({ config, platform: 'chromium' }).value;
  const compiled = compileRouting({
    config: effective,
    mode: 'rule',
    state: { selected: {}, health: {} },
    ruleSets: {},
  });
  const generated = groupViews({ effective, compiled, usesPreset: true }, {});
  const primary = generated.find((group) => group.name === PRIMARY_GROUP);
  expect(generated.find((group) => group.name === AUTO_GROUP)?.label).toBe('Auto-select');
  expect(primary?.members.find((member) => member.name === AUTO_GROUP)?.label).toBe('Auto-select');

  const custom = groupViews({ effective, compiled, usesPreset: false }, {});
  expect(custom.find((group) => group.name === AUTO_GROUP)?.label).toBeUndefined();
  expect(custom.flatMap((group) => group.members).every((member) => !member.label)).toBe(true);
});
