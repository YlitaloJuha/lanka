import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '*.pw.ts',
  workers: 1,
  outputDir: '../../test-results/providers',
  timeout: 60_000,
  expect: { timeout: 12_000 },
  reporter: 'list',
  use: {
    browserName: 'chromium',
    actionTimeout: 12_000,
    viewport: { width: 1240, height: 860 },
    screenshot: 'only-on-failure',
  },
});
