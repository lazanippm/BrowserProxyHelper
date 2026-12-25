// Keep docs/COMPAT.md in sync with the capability registry.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMPAT_FILE, renderMatrix, updateCompat } from './compat.ts';

describe('Compatibility matrix', () => {
  it('matches the registry (run pnpm compat to regenerate)', () => {
    const text = readFileSync(COMPAT_FILE, 'utf8');
    expect(updateCompat(text)).toBe(text);
  });

  it('groups unsupported protocols and lists platform differences separately', () => {
    const matrix = renderMatrix();
    expect(matrix).toMatch(/\| `ss`, `ssr`, `vmess`.*\| ❌ \| ❌ \|/);
    expect(matrix).toMatch(/\| `socks5` \| ⚠️ \| ⚠️ \| \*\*Chromium\*\* .*\*\*Firefox\*\* /);
  });
});
