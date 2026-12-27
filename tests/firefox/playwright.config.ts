import { defineConfig } from '@playwright/test';

// Load the built extension into an installed Firefox. Run pnpm build:firefox first.
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.e2e.ts',
  workers: 1,
  reporter: 'list',
  timeout: 60_000,
});
