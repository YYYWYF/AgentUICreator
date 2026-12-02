import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: 'history-grouping-host.spec.ts',
  outputDir: 'test-results/history-grouping',
  workers: 1,
  timeout: 180_000,
  use: { browserName: 'chromium', timezoneId: 'Asia/Shanghai', screenshot: 'only-on-failure' },
});
