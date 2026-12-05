import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "browser-css.spec.ts",
  outputDir: `./test-results/browser-css-${process.env.AGENT_UI_BROWSER_MAJOR ?? "current"}`,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 30_000 },
  use: {
    browserName: "chromium",
    viewport: { width: 1440, height: 1000 },
    launchOptions: process.env.AGENT_UI_BROWSER_EXECUTABLE
      ? { executablePath: process.env.AGENT_UI_BROWSER_EXECUTABLE }
      : {},
  },
});
