import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: 'empty-history-host.spec.ts',
  outputDir: 'test-results/empty-history',
  workers: 1,
  timeout: 180_000,
  use: { browserName: 'chromium', viewport: { width: 1440, height: 900 }, screenshot: 'only-on-failure' },
});
