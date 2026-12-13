import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/web/src/**/*.test.{ts,tsx}', 'apps/mcp-views/*.test.ts', 'apps/host-admin/*.test.ts', 'scripts/**/*.test.ts'],
    testTimeout: 15000,
    // A gate is a test in a hook
    hookTimeout: 15000,
    execArgv: ['--no-experimental-webstorage'],
    // `pnpm coverage`: lines and branches the unit tests run, per package (HTML in coverage/)
    coverage: {
      provider: 'v8',
      include: ['packages/core/src/**/*.ts', 'apps/web/src/**/*.{ts,tsx}'],
      exclude: ['**/*.test.{ts,tsx}', '**/fake-*.ts', 'apps/web/src/dev/**'],
      reporter: ['text-summary', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
      // A floor under today's numbers (2026-10-20: core 97 % lines); the web app is covered by e2e/, the Rust crates by cargo test
      thresholds: {
        'packages/core/src/**': { lines: 95, branches: 84 },
      },
    },
  },
});
