// The Assistant: a bottom panel under the page (not a tab of the right panel), with no header or tab strip. The sidebar row and ⌘J open it;
// the list is its only switcher (New chat and Close at its top); the provider's logo shows which AI it is; a pending approval is announced.

import { randomBytes } from 'node:crypto';
import { expect, test } from './test.ts';
import { chatRow, clickCanvas, newCanvas, newChat, openAgents, ownAgent, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

const TAG = randomBytes(3).toString('hex');

test('the Assistant is a bottom panel: New chat adds a row, the list switches, the right panel has no Agents tab, a pending approval is announced', async ({ page, request }) => {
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

  // The sidebar row opens it under the page, the page's width; ⌘J closes and opens it again
  const region = await openAgents(page);
  await expect(page.getByRole('complementary', { name: 'Assistant' })).toBeVisible();
  // Once the right panel has slid away and it has grown in
  await expect
    .poll(async () => {
      const main = (await page.locator('.shell-main').boundingBox())!;
      const bar = (await page.locator('.assistant').boundingBox())!;
      return Math.abs(bar.width - main.width) < 2 && bar.y > main.y + main.height - 1;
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
  await message.press('Enter');
  await expect(chatRow(page, 'First topic', AGENT)).toHaveAttribute('aria-current', 'true');
  // Said, the logo stays small by the CLI's name, still and decorative
  await expect(chat.locator('.chat-empty')).toHaveCount(0);
  await expect(chat.locator('.chat-state .provider-logo')).toHaveAttribute('aria-hidden', 'true');
  await expect(chat.locator('.provider-logo')).toHaveCount(1);
  await newChat(page).click();
  await expect(chatRow(page, /^New chat/, AGENT)).toHaveAttribute('aria-current', 'true');
  await chatRow(page, 'First topic', AGENT).click();
  await expect(chatRow(page, 'First topic', AGENT)).toHaveAttribute('aria-current', 'true');
  await chatRow(page, /^New chat/, AGENT).click();
  await expect(chatRow(page, /^New chat/, AGENT)).toHaveAttribute('aria-current', 'true');
  await chatRow(page, 'First topic', AGENT).click();

  // Answered, then a pending approval (it comes to the agent's newest chat): it is said to be waiting for me
  const [first] = ((await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: { id: string }[] }).requests;
  await request.post(`/api/v1/requests/${first!.id}/reply`, { headers: auth, data: { text: 'On it.' } });
  await expect(chat.getByText('On it.')).toBeVisible();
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
