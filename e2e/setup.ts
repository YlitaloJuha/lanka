// First start on each engine: its person's name. Each person's saved browser state is e2e/.auth/<port>/<who>.json, and
// host.json beside them holds their sessions on the host.

import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from './test.ts';
import { ANN, AUTH_DIR, BEA, recoveryLink, stateOf } from './people.ts';
import { ENGINE_URL, HOST_URL, HOST_VIA } from './ports.ts';

/** The other specs start from a quiet app: a blank canvas made from the first visit's New canvas prompt, no tips and no tour;
 *  e2e/onboarding.spec.ts and e2e/tour.spec.ts cover them. A look stays in its browser too, or one test's would reach
 *  the next through the account; e2e/look-sync.spec.ts covers that. */
async function quiet(page: Page) {
  await expect(page).toHaveURL(/\/c\//);
  await page.evaluate(async () => {
    localStorage.setItem('lanka.lookSync', 'off');
    await fetch('/api/me/onboarding', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tipsOff: true, tour: 'ended' }) });
  });
  await expect(page.getByRole('region', { name: 'Projects' })).toBeVisible();
}

/** An engine's first start: the person's name, then a blank canvas from the New canvas prompt. */
async function firstStart(page: Page, url: string, who: { name: string }) {
  await page.goto(url);
  await page.getByLabel('What should Lanka call you?').fill(who.name);
  await page.getByRole('button', { name: 'Trackpad', exact: true }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  const prompt = page.getByRole('dialog', { name: 'New canvas' });
  await prompt.getByLabel('Title').fill('E2E Start');
  expect(await page.evaluate(() => localStorage.getItem('lanka.wheel'))).toBe('pan');
  await prompt.getByRole('button', { name: 'Create canvas' }).click();
  await expect(page.getByRole('banner').getByRole('textbox')).toHaveValue('E2E Start');
  await quiet(page);
}

test('first start: Ann on her engine', async ({ page }) => {
  await firstStart(page, ENGINE_URL.ann, ANN);
  await page.context().storageState({ path: stateOf('ann') });
});

test('first start: Bea on her engine', async ({ page }) => {
  await firstStart(page, ENGINE_URL.bea, BEA);
  await page.context().storageState({ path: stateOf('bea') });
});

test('Ann and Bea get sessions on the host for the specs’ own calls: a key of the test’s own, added by a recovery link', async ({ request }) => {
  const tokens: Record<string, string> = {};
  for (const who of ['ann', 'bea'] as const) {
    const { token, password } = await recoveryLink(who);
    const publicKey = (generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }) as { x: string }).x;
    const res = await request.post(`${HOST_URL}/api/join`, { data: { token, password, publicKey, deviceName: 'e2e' } });
    expect(res.status()).toBe(200);
    tokens[who] = ((await res.json()) as { token: string }).token;
    expect(tokens[who]).toBeTruthy();
  }
  writeFileSync(`${AUTH_DIR}/host.json`, `${JSON.stringify(tokens)}\n`);
});

test("Ann's and Bea's engines join the host with a recovery link (their keys): hosted projects sync through it", async ({ browser }) => {
  for (const who of ['ann', 'bea'] as const) {
    const context = await browser.newContext({ storageState: stateOf(who) });
    const { token, password } = await recoveryLink(who);
    const res = await context.request.post(`${ENGINE_URL[who]}/api/join`, { data: { host: HOST_VIA[who], token, password } });
    expect(res.status()).toBe(200);
    await context.close();
  }
});
