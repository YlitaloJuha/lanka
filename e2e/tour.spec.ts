// The interface tour: offered once to a new person; each stop outlines its part and opens its panel tab or menu; ← → and
// Esc; a reload resumes; the AI stop opens the Assistant, says what an agent can do and offers Connect AI; Done puts
// the panel back as it was; Help starts it again; its last stop is Settings.

import { expect, test, type Page } from './test.ts';
import { freshEngine, skipAgentSetup } from './people.ts';

const card = (page: Page) => page.locator('.tour-card');
const onStop = async (page: Page, title: string) => {
  await expect(page.getByRole('dialog', { name: title })).toBeVisible();
  await expect(page.locator('.tour-ring').first()).toBeVisible();
};

test('a new person is offered the tour, and it walks every part', async ({ browser }) => {
  test.setTimeout(60_000);
  const engine = await freshEngine();
  const context = await browser.newContext({ baseURL: engine.url });
  try {
    const page = await context.newPage();
    await page.goto('/');
    const name = page.getByLabel('What should Lanka call you?');
    await expect(name).toBeFocused();
    const portrait = page.locator('.launch-id .launch-initials');
    await expect(portrait.locator('svg')).toBeVisible();
    await name.fill('Dee Tourist');
    await expect(portrait).toHaveText('DT');
    const start = page.getByRole('button', { name: 'Start', exact: true });
    await expect(start).toBeDisabled({ timeout: 1500 });
    const mouse = page.getByRole('button', { name: 'Mouse', exact: true });
    await expect(mouse).toHaveAccessibleDescription(/Scroll to zoom/);
    await page.keyboard.press('Tab');
    await expect(mouse).toBeFocused();
    await page.keyboard.press('Space');
    await expect(mouse).toHaveAttribute('aria-pressed', 'true');
    await start.click();
    await skipAgentSetup(page);
    // The New canvas prompt: Blank (focused), Enter
    await expect(page.getByRole('dialog', { name: 'New canvas' }).getByRole('radio', { name: /^Blank/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('banner').getByRole('textbox')).toHaveValue('Untitled Canvas');
    const aside = page.getByRole('complementary', { name: 'Panel' });
    await expect(aside).toHaveCount(0);

    // Offered, instead of tips
    const offer = page.getByRole('status', { name: 'A tour of Lanka' });
    await expect(offer).toBeVisible();
    await expect(page.getByRole('status', { name: /^Tip:/ })).toHaveCount(0);
    await offer.getByRole('button', { name: 'Start the tour' }).click();

    // The canvas, then the sidebar's parts
    await onStop(page, 'Your canvas');
    await expect(card(page)).toContainText('1 of 10');
    await expect(card(page)).not.toContainText(/mouse|trackpad/i);
    expect(await page.evaluate(() => localStorage.getItem('lanka.wheel'))).toBe('zoom');
    await card(page).getByRole('button', { name: 'Next' }).click();
    await onStop(page, 'Projects');
    await expect(card(page)).toContainText('Overview');
    await page.keyboard.press('ArrowRight');
    await onStop(page, 'Search and actions');
    await page.keyboard.press('ArrowRight');
    await onStop(page, 'My tasks');
    await expect(page.locator('.tour-ring')).toHaveCount(1);
    // The panel opens at its stop, at the canvas's Tasks
    await page.keyboard.press('ArrowRight');
    await onStop(page, 'The panel');
    await expect(page.getByRole('region', { name: 'Tasks', exact: true })).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await onStop(page, 'My tasks');
    await expect(aside).toHaveCount(0);

    // A reload comes back to the same stop
    await page.waitForTimeout(600);
    await page.reload();
    await onStop(page, 'My tasks');

    // Through to the AI stop: what an agent can do, and Connect AI (the tour waits behind the dialog)
    for (const title of ['The panel', 'The Assistant']) {
      await card(page).getByRole('button', { name: 'Next' }).click();
      await onStop(page, title);
    }
    await expect(page.getByRole('region', { name: 'Tasks', exact: true })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Assistant' })).toBeVisible();
    await expect(page.locator('.tour-ring')).toHaveCount(1);
    await expect(card(page)).toContainText('Codex CLI');
    await expect(card(page)).toContainText('Suggest edits');
    await expect(card(page)).toContainText('Shift+Tab');
    await card(page).getByRole('button', { name: 'Connect AI' }).click();
    const connect = page.getByRole('dialog', { name: 'Settings' });
    await expect(connect.getByRole('heading', { name: 'Providers', level: 1 })).toBeVisible();
    await connect.getByRole('button', { name: 'Close' }).click();
    await onStop(page, 'The Assistant');

    // The bell's stop opens it
    await card(page).getByRole('button', { name: 'Next' }).click();
    await onStop(page, 'Notifications');
    await expect(page.getByRole('region', { name: 'Notifications' })).toBeVisible();
    await card(page).getByRole('button', { name: 'Next' }).click();
    await onStop(page, 'Canvas view');
    await expect(card(page)).toContainText('Exit reading');
    await expect(card(page)).toContainText('Status');
    await expect(page.getByRole('region', { name: 'Notifications' })).toHaveCount(0);
    await expect(page.locator('.tour-ring')).toHaveCount(1);
    await card(page).getByRole('button', { name: 'Next' }).click();
    await onStop(page, 'Sidebar actions');
    await expect(card(page)).toContainText('Connect AI');
    await expect(card(page)).not.toContainText('interface size');
    const tools = page.getByRole('group', { name: 'Sidebar actions' });
    await expect(tools.getByRole('button', { name: 'Help' })).toBeVisible();
    await expect(tools.getByRole('button', { name: 'Connect AI' })).toBeVisible();
    await expect(page.locator('.tour-ring')).toHaveCount(1);
    await expect(card(page)).toContainText('9 of 10');
    await card(page).getByRole('button', { name: 'Next' }).click();
    await onStop(page, 'Settings');
    const settings = (await tools.getByRole('button', { name: 'Settings' }).boundingBox())!;
    await expect.poll(async () => (await page.locator('.tour-ring').boundingBox())?.width).toBeLessThan(settings.width + 30);
    await expect(card(page)).toContainText('10 of 10');
    await card(page).getByRole('button', { name: 'Next' }).click();
    await expect(page.getByRole('dialog', { name: 'That’s it' })).toBeVisible();
    await expect(page.locator('.tour-ring')).toHaveCount(0);
    await card(page).getByRole('button', { name: 'Done' }).click();
    await expect(card(page)).toHaveCount(0);

    // The panel as before (closed), never offered again
    await expect(aside).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('lanka.tourPanel'))).toBeNull();
    await page.waitForTimeout(600);
    await page.reload();
    await expect(page.getByRole('banner').getByRole('textbox')).toHaveValue('Untitled Canvas');
    await expect(offer).toHaveCount(0);

    // Help starts it again; Esc ends it
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('dialog', { name: 'Help' }).getByRole('button', { name: 'Take the tour' }).click();
    await onStop(page, 'Your canvas');
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
  } finally {
    await context.close();
    await engine.stop();
  }
});
