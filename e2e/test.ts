// The browser tests' `test`:
// - every browser context carries the engines' key cookie (e2e/ports.ts), as the desktop app's window does;
// - a test's pages go to the engine of the person whose session it uses;
// - it closes the browser contexts a test opened itself (`pageAs`, `browser.newContext`), so pages left open don't keep
//   refetching through the later tests and slow the servers down.

import { test as base, type Browser } from '@playwright/test';
import { ENGINE_KEY, ENGINE_URL } from './ports.ts';

export { expect } from '@playwright/test';
export type { APIRequestContext, Page, WebSocketRoute } from '@playwright/test';

const keyed = new WeakSet<Browser>();

export const test = base.extend<{ closeOwnContexts: void }, { engineKey: void }>({
  engineKey: [
    async ({ browser }, use) => {
      if (!keyed.has(browser)) {
        keyed.add(browser);
        const newContext = browser.newContext.bind(browser);
        browser.newContext = async (options) => {
          const context = await newContext(options);
          await context.addCookies([{ name: 'lanka-engine', value: ENGINE_KEY, url: ENGINE_URL.ann, httpOnly: true, sameSite: 'Strict' }]);
          return context;
        };
      }
      await use();
    },
    { auto: true, scope: 'worker' },
  ],
  baseURL: async ({ baseURL, storageState }, use, info) => {
    if (info.project.name === 'setup') return use(baseURL);
    await use(typeof storageState === 'string' && storageState.endsWith('bea.json') ? ENGINE_URL.bea : baseURL);
  },
  closeOwnContexts: [
    async ({ browser }, use) => {
      const before = new Set(browser.contexts());
      await use();
      await Promise.all(browser.contexts().filter((c) => !before.has(c)).map((c) => c.close().catch(() => {})));
    },
    { auto: true },
  ],
});
