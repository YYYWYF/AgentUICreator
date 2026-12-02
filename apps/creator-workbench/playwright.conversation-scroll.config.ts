import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: 'conversation-scroll-boundary-host.spec.ts',
  outputDir: 'test-results/conversation-scroll',
  workers: 1,
  timeout: 120_000,
  use: { browserName: 'chromium', screenshot: 'only-on-failure' },
});
