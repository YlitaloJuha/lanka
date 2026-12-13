// Browser tests (e2e/): a host and one engine per person (Ann, Bea), each on a fresh temp folder (e2e/server.ts), each
// engine's first start, then the main flows.
// Run with `pnpm test:e2e` (builds the web app first). `pnpm test:webkit` runs a smoke set in WebKit too: the desktop
// app draws with it on a Mac.

import { defineConfig, devices } from '@playwright/test';
import { ENGINE_URL, PORT } from './e2e/ports.ts';

/** The smoke set in WebKit (Safari's engine, the Mac app's window). */
const WEBKIT = ['canvas.spec.ts', 'drag-ease.spec.ts', 'tracking.spec.ts', 'features.spec.ts'];

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  // CI's runners take several times longer than a laptop over the same steps
  timeout: process.env.CI ? 60_000 : 30_000,
  expect: { timeout: 10_000 },
  use: { ...devices['Desktop Chrome'], baseURL: ENGINE_URL.ann, trace: 'retain-on-failure' },
  webServer: {
    command: 'node e2e/server.ts',
    url: `http://127.0.0.1:${PORT}/`,
    env: { E2E_PORT: String(PORT) },
    reuseExistingServer: false,
    timeout: 60_000,
    // A clean stop, so the server removes its temp folder
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
  },
  projects: [
    { name: 'setup', testMatch: 'setup.ts' },
    // Each person on their own engine, with the host running
    { name: 'engines', testMatch: '*.spec.ts', testIgnore: ['desktop-rs/**'], dependencies: ['setup'] },
    ...(process.env.E2E_WEBKIT ? [{ name: 'webkit', testMatch: WEBKIT, dependencies: ['setup'], use: { ...devices['Desktop Safari'], baseURL: ENGINE_URL.ann } }] : []),
  ],
});
