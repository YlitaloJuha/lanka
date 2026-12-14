// The Assistant: a floating conversation beside a list of sessions. The sidebar row and ⌘J open it;
// the list is its only switcher (New chat and Close at its top); the provider's logo shows which AI it is; a pending approval is announced.

import { randomBytes } from 'node:crypto';
import { expect, test } from './test.ts';
import { chatRow, clickCanvas, newCanvas, newChat, openAgents, ownAgent, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

const TAG = randomBytes(3).toString('hex');

test('the Assistant floats over the page: New chat adds a row, the list switches, the right panel has no Agents tab, a pending approval is announced', async ({ page, request }) => {
  const AGENT = `E2E assistant ${TAG}`;
  await page.goto('/');
  const { auth } = await ownAgent(page, AGENT);
  await newCanvas(page, `E2E Assistant ${TAG}`);
  await clickCanvas(page);

  // The right panel has Tasks, Comments, Changes: nothing named Agents or Assistant
  await page.keyboard.press('ControlOrMeta+.');
  const tabs = page.getByRole('complementary', { name: 'Panel' }).getByRole('tablist', { name: 'Panel' });
  await expect(tabs.getByRole('tab')).toHaveText([/^Tasks/, /^Comments/, /^Changes/]);
  await page.getByRole('button', { name: 'Close the panel' }).click();

  const launch = page.getByRole('button', { name: 'Open AI chat' });
  await launch.click();
  await page.getByRole('button', { name: 'Collapse AI chat' }).click();
  await expect(page.getByRole('button', { name: 'Expand AI chat' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+j');
  await page.getByRole('button', { name: 'Close the Assistant' }).click();

  // The sidebar row opens it over the page; ⌘J closes and opens it again
  const region = await openAgents(page);
  await expect(page.getByRole('complementary', { name: 'Assistant' })).toBeVisible();
  // Once the right panel has slid away and it has grown in
  await expect
    .poll(async () => {
      const main = (await page.locator('.shell-main').boundingBox())!;
      const bar = (await page.locator('.assistant').boundingBox())!;
      return bar.width < main.width && bar.y > main.y && bar.y + bar.height < main.y + main.height;
    })
    .toBe(true);
  await page.keyboard.press('ControlOrMeta+j');
  await expect(region).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+j');
  await expect(region).toBeVisible();

  // New chat: a row and an empty chat, the provider's logo greeting; another: a second row; the list switches
  const list = page.getByRole('navigation', { name: 'Chats and asks' });
  await newChat(page).click();
  const chat = page.getByRole('region', { name: `Chat with ${AGENT}` });
  const message = chat.getByLabel(`Message to ${AGENT}`);
  await expect(chat.locator('.chat-empty .provider-logo[data-cli="claude"]')).toBeVisible();
  await message.fill('First topic');
  await region.getByRole('button', { name: 'Collapse AI chat' }).click();
  await expect(chat).toBeHidden();
  await page.getByRole('button', { name: 'Expand AI chat' }).click();
  await expect(message).toBeFocused();
  await expect(message).toHaveValue('First topic');
  await region.getByRole('button', { name: 'Collapse AI chat' }).click();
  await launch.click();
  await expect(message).toHaveValue('First topic');
  await message.press('Enter');
  await expect(chatRow(page, 'First topic', AGENT)).toHaveAttribute('aria-current', 'true');
  // Said, the logo stays small by the CLI's name, still and decorative
  await expect(chat.locator('.chat-empty')).toHaveCount(0);
  await expect(chat.locator('.chat-state .provider-logo')).toHaveAttribute('aria-hidden', 'true');
  await expect(chat.locator('.chat-chip .provider-logo[data-cli="claude"]')).toBeVisible();
  expect((await list.boundingBox())!.x + (await list.boundingBox())!.width).toBeLessThan((await chat.boundingBox())!.x);
  const panel = page.locator('.assistant');
  for (const [edge, dx, dy] of [['right', -48, 0], ['top', 0, -40]] as const) {
    const handle = panel.locator(`:scope > .resize-handle.is-${edge}`);
    const before = (await panel.boundingBox())!;
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy);
    await page.mouse.up();
    await expect.poll(async () => edge === 'right' ? (await panel.boundingBox())!.width < before.width : (await panel.boundingBox())!.height > before.height).toBe(true);
    await handle.dblclick();
  }
  await newChat(page).click();
  await expect(chatRow(page, /^New chat/, AGENT)).toHaveAttribute('aria-current', 'true');
  await chatRow(page, 'First topic', AGENT).click();
  await expect(chatRow(page, 'First topic', AGENT)).toHaveAttribute('aria-current', 'true');
  await chatRow(page, /^New chat/, AGENT).click();
  await expect(chatRow(page, /^New chat/, AGENT)).toHaveAttribute('aria-current', 'true');
  await chatRow(page, 'First topic', AGENT).click();

  // Answered, then a pending approval (it comes to the agent's newest chat): it is said to be waiting for me
  const [first] = ((await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: { id: string }[] }).requests;
  await region.getByRole('button', { name: 'Collapse AI chat' }).click();
  const compact = page.getByRole('button', { name: 'Expand AI chat' });
  await expect(compact).toContainText('First topic');
  await expect(compact.locator('.chat-ring')).toBeVisible();
  // Other conversations can already have unread replies on this engine.
  const sidebar = page.getByRole('navigation', { name: 'Sidebar' }).getByRole('button', { name: /^Assistant\b/ });
  const beforeReply = await sidebar.getAttribute('aria-label');
  await request.post(`/api/v1/requests/${first!.id}/reply`, { headers: auth, data: { text: 'On it.\n\n```mermaid\nflowchart LR\nA[Draft] --> B[Review]\n```' } });
  await expect(compact.locator('.badge-mark')).toBeVisible();
  await expect(compact.locator('.chat-ring')).toHaveCount(0);
  await compact.click();
  await expect(chat.getByText('On it.')).toBeVisible();
  await expect(chatRow(page, 'First topic', AGENT)).not.toHaveClass(/is-unread/);
  await expect(sidebar).toHaveAttribute('aria-label', beforeReply!);
  await expect(chat.locator('.chat-scroll .mermaid svg').first()).toBeVisible();
  const header = chat.locator('.conv-head');
  const before = (await panel.boundingBox())!;
  const grip = (await header.boundingBox())!;
  await page.mouse.move(grip.x + 40, grip.y + 14);
  await page.mouse.down();
  await page.mouse.move(grip.x + 16, grip.y - 36);
  await page.mouse.up();
  await expect.poll(async () => (await panel.boundingBox())!.y).toBeLessThan(before.y - 35);
  await header.dblclick();
  await expect.poll(async () => (await panel.boundingBox())!.y).toBeCloseTo(before.y, 0);
  await chatRow(page, /^New chat/, AGENT).click();
  await request.get('/api/v1/requests/wait?timeout=0', { headers: auth });
  await request.post('/api/v1/approvals', { headers: auth, data: { tool_name: 'Bash', tool_input: { command: 'ls' } } });
  const card = chat.getByRole('group', { name: `${AGENT} asks to use Bash` });
  await expect(card).toBeVisible();
  await expect(page.locator('body > .sr-only[aria-live="assertive"]')).toContainText('The assistant is waiting for you');
  await card.getByRole('button', { name: 'Allow' }).click();
  await expect(card.getByRole('button', { name: 'Allow' })).toHaveCount(0);

  // The provider selector by the composer names the AI and says its state in its tooltip
  await expect(chat.locator('.chat-state .chat-provider')).toHaveAttribute('title', /^Claude Code: /);

  // Its chats archive, so later specs start clean
  const mine = list.locator('.msg-li').filter({ hasText: AGENT }).getByRole('button', { name: /^Archive/ });
  await mine.first().click();
  await mine.first().click();
  await expect(mine).toHaveCount(0);

  // Open or closed stays as it was after a reload; Close sits in the list's top
  await page.reload();
  await expect(page.getByRole('region', { name: 'Assistant', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close the Assistant' }).click();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Assistant', exact: true })).toHaveCount(0);
});
