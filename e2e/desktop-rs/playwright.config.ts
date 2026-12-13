// The Tauri app's real window (apps/desktop-rs): Playwright runs the specs, the app is driven through its e2e build's
// control port (app.ts), since no WebDriver reaches WKWebView. `pnpm test:desktop-rs` bundles the engine and builds first.

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: 'list',
});
