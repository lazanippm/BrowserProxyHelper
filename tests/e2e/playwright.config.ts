import { defineConfig } from '@playwright/test';
import type { ExtensionChannel } from './launch.ts';

// Load the built extension. Run pnpm build first.
// - chromium uses the bundled Chromium and --load-extension by default in CI.
// - msedge uses local Edge and CDP Extensions.loadUnpacked because stable releases no longer accept --load-extension.
export default defineConfig<object, { extensionChannel: ExtensionChannel }>({
  testDir: '.',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 60_000,
  projects: [
    { name: 'chromium', use: { extensionChannel: 'chromium' } },
    { name: 'msedge', use: { extensionChannel: 'msedge' } },
  ],
});
