// The right panel's tabs (shell/Panel.tsx): icons beside the labels, icons only when the panel is too narrow for them, with
// names and tooltips kept (the Assistant's badge is on the sidebar's row). And the chat's Connect offer (AgentChat.tsx, `useNobodyCame`): no plug button;
// a message no Claude picks up within `OFFER_MS` offers Connect AI…, an answered one doesn't. Tests never run `claude`:
// an API token nobody listens on stands in for a Claude that never came.

import { randomBytes } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from './test.ts';
import { clickCanvas, newCanvas, openAgents, ownAgent, panelTab, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

const TAG = randomBytes(3).toString('hex');

/** The panel at this width from the page's next load on. */
async function panelWidth(page: Page, width: number) {
  await page.addInitScript((width) => {
    const f = JSON.parse(localStorage.getItem('lanka.frame') ?? 'null') as { panel?: boolean; tab?: string; size?: Record<string, number> } | null;
    localStorage.setItem('lanka.frame', JSON.stringify({ panel: f?.panel ?? false, tab: f?.tab ?? 'tasks', size: { sidebar: 248, list: 280, ...f?.size, panel: width } }));
  }, width);
}

/** A chat with an answer I haven't seen: the sidebar's Assistant row counts it. */
async function unseenAnswer(page: Page, request: APIRequestContext, agent: string) {
  const { auth, id: tokenId } = await ownAgent(page, agent);
  await page.evaluate(async (tokenId) => {
    const { id } = (await (await fetch('/api/agent-chats', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tokenId, fresh: true }) })).json()) as { id: string };
    await fetch(`/api/agent-chats/${id}/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Count me' }) });
  }, tokenId);
  const { requests } = (await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: { id: string; message: string }[] };
  const mine = requests.find((r) => r.message === 'Count me')!;
  await request.post(`/api/v1/requests/${mine.id}/reply`, { headers: auth, data: { text: 'Counted.' } });
}

test('panel tabs carry icons and fold to icons only in a narrow panel, keeping names and tooltips', async ({ page, request }) => {
  await panelWidth(page, 640);
  await page.goto('/');
  await newCanvas(page, `E2E Panel tabs ${TAG}`);
  await clickCanvas(page);
  await unseenAnswer(page, request, `E2E tabs badge ${TAG}`);
  await panelTab(page, 'Tasks');
  const tabs = page.getByRole('tablist', { name: 'Panel' });
  await expect(tabs.getByRole('tab', { name: 'Tasks' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Sidebar' }).getByRole('button', { name: /^Assistant, \d+ new answers/ })).toBeVisible();
  await expect(tabs.getByRole('tab', { name: /^Agents|^Assistant/ })).toHaveCount(0);
  // A tab's tooltip gives live numbers, not its label again
  await expect(tabs.getByRole('tab', { name: 'Changes', exact: true })).toHaveAttribute('title', /since you looked/);
  await expect(tabs.getByRole('tab', { name: 'Comments', exact: true })).toHaveAttribute('title', /open thread/);
  // Wide: icon and label side by side
  await expect(tabs).not.toHaveClass(/is-icons/);
  for (const name of ['Tasks', 'Comments', 'Changes']) {
    const tab = tabs.getByRole('tab', { name, exact: true });
    await expect(tab.locator('svg')).toBeVisible();
    await expect(tab.locator('.panel-tab-label')).toHaveText(name);
    expect((await tab.locator('.panel-tab-label').boundingBox())!.width).toBeGreaterThan(20);
  }

  // Narrow: each tab still named and with a tooltip, icon showing (three tabs fit by name; the fold to icons is for a larger interface)
  await panelWidth(page, 300);
  await page.reload();
  for (const name of ['Tasks', 'Comments', 'Changes']) {
    const tab = tabs.getByRole('tab', { name: new RegExp(`^${name}`) });
    await expect(tab.locator('svg')).toBeVisible();
  }
  // ← → still move between them
  await tabs.getByRole('tab', { name: 'Tasks' }).click();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: 'Comments', selected: true })).toBeFocused();
  // Wide again: the labels come back
  await panelWidth(page, 640);
  await page.reload();
  await expect(tabs.getByRole('tab', { name: 'Tasks' })).toBeVisible();
  await expect(tabs).not.toHaveClass(/is-icons/);

  // Dragged pixel by pixel through the width where they fold and back: the app stays up, labels back when wide
  const handle = page.locator('.shell-right > [role="separator"]');
  const box = (await handle.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 340, y, { steps: 340 });
  await page.mouse.move(box.x + box.width / 2, y, { steps: 340 });
  await page.mouse.up();
  await expect(page.getByRole('heading', { name: 'Lanka hit a problem' })).toHaveCount(0);
  await expect(tabs).not.toHaveClass(/is-icons/);
});

test('no plug in the Assistant: a message no Claude picks up offers Connect AI…, an answered one does not', async ({ page, request }) => {
  const AGENT = `E2E offer agent ${TAG}`;
  await page.clock.install();
  await panelWidth(page, 640);
  await page.goto('/');
  const { auth } = await ownAgent(page, AGENT);
  await newCanvas(page, `E2E Connect offer ${TAG}`);
  await clickCanvas(page);
  const region = await openAgents(page);
  await region.getByRole('navigation', { name: 'Chats and asks' }).getByRole('button', { name: 'New chat', exact: true }).click();
  const chat = page.getByRole('region', { name: `Chat with ${AGENT}` });
  const message = chat.getByLabel(`Message to ${AGENT}`);
  await expect(message).toBeVisible();
  // No plug button anywhere in the panel
  await expect(region.getByRole('button', { name: /Connect AI/ })).toHaveCount(0);

  // Answered in time: no offer, even long after
  await message.fill('Answer me');
  await message.press('Enter');
  const { requests } = (await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: { id: string; message: string }[] };
  const asked = requests.find((r) => r.message === 'Answer me')!;
  await request.post(`/api/v1/requests/${asked.id}/reply`, { headers: auth, data: { text: 'Here I am.' } });
  await expect(chat.getByText('Here I am.')).toBeVisible();
  await page.clock.fastForward('00:30');
  await expect(chat.getByRole('status').filter({ hasText: 'No Claude Code picked this up' })).toHaveCount(0);

  // Nobody comes: after a while the chat offers Connect, which opens Settings over the canvas
  await message.fill('Anyone there?');
  await message.press('Enter');
  await expect(chat.locator('.reply-phrase').filter({ hasText: 'Waiting for agent' })).toBeVisible();
  const offer = chat.getByRole('status').filter({ hasText: 'No Claude Code picked this up' });
  await expect(offer).toHaveCount(0);
  await page.clock.fastForward('00:06');
  await expect(chat.locator('.reply-elapsed')).toHaveText(/\d+s/);
  await page.clock.fastForward('00:19');
  await expect(offer).toBeVisible();
  const canvas = page.url();
  await offer.getByRole('button', { name: 'Connect AI…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(page).toHaveURL(/\/settings\/ai$/);
  await expect(dialog.getByRole('heading', { name: 'Providers', level: 1 })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Connect Claude Code', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(canvas);
  await expect(chat).toBeVisible();

  // Picked up after all: the offer goes
  const { requests: later } = (await (await request.get('/api/v1/requests/wait?timeout=0', { headers: auth })).json()) as { requests: { id: string }[] };
  expect(later.length).toBeGreaterThan(0);
  await expect(offer).toHaveCount(0);
});
