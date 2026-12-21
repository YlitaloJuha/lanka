import { todayIso } from '../packages/core/src/canvases/format.ts';
import type { AiUsageDay } from '../packages/core/src/api.ts';
import { expect, test } from './test.ts';
import { stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

test('Usage shows reported tokens, filters by provider and date, and marks missing prices', async ({ page }) => {
  const now = new Date();
  const lastWeek = todayIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7));
  const day: AiUsageDay = { day: todayIso(now), cli: 'codex', input: 90, cached: 30, output: 10, runs: 1, costUsd: null, priced: 0 };
  const days = [day, { ...day, day: lastWeek }, { ...day, cli: 'claude', runs: 2, priced: 2, costUsd: 0.18 }];
  await page.route('**/api/ai/usage', (route) => route.fulfill({ json: { days, limits: [] } }));
  await page.goto('/settings/usage');
  const summary = page.getByRole('region', { name: 'Usage summary' });
  await expect(summary.getByLabel('Total tokens')).toHaveText('300');
  await page.getByRole('tab', { name: '7d' }).click();
  await expect(summary.getByLabel('Total tokens')).toHaveText('200');
  await page.getByRole('tab', { name: 'Cost' }).click();
  await expect(summary).toContainText('$0.18');
  await expect(summary).toContainText('2 of 3 runs');
  await page.getByRole('button', { name: 'All providers' }).click();
  await page.getByRole('menuitemradio', { name: 'Codex CLI' }).click();
  await expect(summary).toContainText('No cost reported');
  await page.getByRole('tab', { name: 'Tokens' }).click();
  const chart = page.getByRole('slider', { name: 'Daily tokens' });
  await chart.focus();
  await chart.press('Home');
  await expect(chart).toHaveAttribute('aria-valuenow', '1');
  await chart.press('End');
  await expect(chart).toHaveAttribute('aria-valuetext', /100 tokens/);
  await page.getByRole('tab', { name: 'Day', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Usage by day' }).locator('tbody tr')).toHaveCount(1);
});

test('Limits only shows reported allowances until reset and keeps the filter on refresh', async ({ page }) => {
  const recordedAt = Date.now();
  const resetsAt = recordedAt + 388_800_000;
  const limits = [
    { cli: 'codex', window: 'weekly', recordedAt, resetsAt, remainingPercent: 1 },
    { cli: 'codex', window: 'credit', recordedAt, resetsAt: null, remainingPercent: 100 },
    { cli: 'claude', window: 'session', recordedAt, resetsAt: recordedAt - 100, remainingPercent: 50 },
  ];
  await page.route('**/api/ai/usage', (route) => route.fulfill({ json: { days: [], limits } }));
  await page.goto('/settings/usage');
  await page.getByRole('tab', { name: 'Limits' }).click();
  await expect(page.getByRole('tablist', { name: 'Usage period' })).toBeHidden();
  await expect(page.getByRole('meter', { name: 'Weekly' })).toHaveAttribute('aria-valuenow', '1');
  await expect(page.getByRole('meter', { name: 'Monthly credit limit' })).toHaveAttribute('aria-valuenow', '100');
  await expect(page.getByRole('meter')).toHaveCount(2);
  await expect(page.getByText('/usage', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'All providers' }).press('ArrowDown');
  await expect(page.getByRole('menu', { name: 'Filter by provider' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Filter by provider' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'All providers' })).toBeFocused();
  await page.getByRole('button', { name: 'All providers' }).click();
  await page.getByRole('menuitemradio', { name: 'Codex CLI' }).click();
  await expect(page.getByText('/usage', { exact: true })).toBeHidden();
  limits.length = 0;
  await page.getByRole('button', { name: 'Refresh usage' }).click();
  await expect(page.getByText('/status', { exact: true })).toBeVisible();
  await expect(page.getByRole('meter')).toHaveCount(0);
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('.ai-usage')).toHaveCount(0);
});

test('Usage recovers after a failed request and points to provider settings when empty', async ({ page }) => {
  let fail = true;
  await page.route('**/api/ai/usage', (route) => route.fulfill(fail ? { status: 500, json: { error: 'Couldn’t load usage' } } : { json: { days: [] } }));
  await page.goto('/settings/usage');
  await expect(page.getByRole('alert')).toContainText('Couldn’t load usage');
  fail = false;
  await page.getByRole('button', { name: 'Refresh usage' }).click();
  await expect(page.getByText('No usage yet')).toBeVisible();
  await page.getByRole('link', { name: 'Manage providers' }).click();
  await expect(page).toHaveURL(/\/settings\/ai$/);
});
