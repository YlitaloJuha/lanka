// Chat with an agent from Agents in the panel (wide: the list beside the chat): the selection bar opens the chat with a focus, Pick area drags a box on
// the canvas, the chat lists under the agent without a canvas label, an agent's answer through the HTTP API arrives
// without a reload, switching canvas shows a quiet line and reaches the agent as `moved`, an answer that asks back shows
// its choices as buttons (a pick is the next message), nothing pops up over an answer, a step to approve gets Approve once and
// Decline (then folds into one line), and archiving a chat's row folds it away. An earlier ask still answers and resolves.
// The chat list and a turn's folded steps: chat-list.spec.ts.

import { randomBytes } from 'node:crypto';
import { expect, test } from './test.ts';
import { addNote, newCanvas, openAgents, ownAgent, stateOf, widePanel, clickCanvas } from './people.ts';

test.use({ storageState: stateOf('ann') });

/** Agents' names with this worker's tag: a worker started again after a failure, or another run's chats, list their own. */
const TAG = randomBytes(3).toString('hex');
const AGENT = `E2E agent ${TAG}`;
const ARCHIVE = `E2E archive agent ${TAG}`;
const OLD = `E2E old agent ${TAG}`;
test.beforeEach(({ page }) => widePanel(page));

test('a chat follows you across canvases and gets its answers live', async ({ page, request }) => {
  await page.goto('/');
  const { auth } = await ownAgent(page, `${AGENT}`);
  await newCanvas(page, 'E2E Agents');
  await addNote(page, 'Budget is 12');
  const note = page.getByRole('group', { name: 'Note: Budget is 12' });

  // The selection bar opens the chat with the selection as its focus
  await note.locator('.lk-node-title').click();
  await page.getByRole('button', { name: 'Ask the assistant about the selection' }).click();
  const chat = page.getByRole('region', { name: `Chat with ${AGENT}` });
  const picked = chat.getByTitle('The focus shows on the canvas; the agent still gets every note');
  await expect(picked).toContainText('Focus: 1 note');
  await chat.getByRole('button', { name: 'Remove the focus' }).click();
  await expect(picked).toHaveCount(0);

  // Pick area, behind the +: drag a box around the note
  await chat.getByRole('button', { name: 'Point at part of the canvas, or add a picture' }).click();
  await chat.getByRole('button', { name: 'Pick area' }).click();
  await expect(page.locator('.lk-area-picker')).toBeVisible();
  await expect(chat).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.locator('.lk-area-picker')).toHaveCount(0);
  await chat.getByRole('button', { name: 'Pick area' }).click();
  const box = (await note.boundingBox())!;
  await page.mouse.move(box.x - 20, box.y - 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await page.mouse.move(box.x + box.width + 20, box.y + box.height + 20, { steps: 4 });
  await page.mouse.up();
  await expect(picked).toContainText('1 note');
  await expect(page.locator('.lk-area-mark')).toBeVisible();

  const message = chat.getByLabel(`Message to ${AGENT}`);
  await message.fill('Double the budget');
  await message.press('Enter');
  const list = page.getByRole('navigation', { name: 'Chats and asks' });
  const row = list.getByRole('button', { name: new RegExp(AGENT) });
  await expect(row).toContainText('Queued');
  // No canvas label on the chat
  await expect(row).not.toContainText('E2E Agents');
  await expect(chat.locator('.reply-phrase').filter({ hasText: 'Waiting for agent' })).toBeVisible();
  // Not listening yet: the chat says what to tell Claude Code, with a copy button
  await expect(chat.getByText(/Not listening\. In Claude Code, say lanka listen/)).toBeVisible();
  await expect(chat.getByRole('button', { name: 'Copy lanka listen' })).toBeVisible();

  // The agent answers through the HTTP API
  type Req = { id: string; kind?: string; message: string; canvas?: { title: string; notes: { title: string; focus?: true }[] }; moved?: unknown; chat: { text: string; about?: string[] }[] };
  const { requests } = (await (await request.get('/api/v1/requests/wait?timeout=0', { headers: auth })).json()) as { requests: Req[] };
  expect(requests).toEqual([expect.objectContaining({ kind: 'chat', message: 'Double the budget', canvas: expect.objectContaining({ title: 'E2E Agents', notes: [expect.objectContaining({ title: 'Budget is 12', focus: true })] }) })]);
  await expect(row).toContainText('Thinking');
  await expect(row.locator('.lk-pill .lk-spin, .lk-pill .chat-ring')).toHaveCount(1);
  await expect(chat.locator('.chat-ring')).toBeVisible();
  const chatId = requests[0]!.id;
  expect((await request.post(`/api/v1/requests/${chatId}/reply`, { headers: auth, data: { text: 'Done: it is 24 now.' } })).status()).toBe(201);
  await expect(chat.getByText('Done: it is 24 now.')).toBeVisible();
  // Read as it arrives: no alert for it
  await expect(page.locator('.toast', { hasText: `${AGENT} answered you` })).toHaveCount(0);

  // Another canvas: a quiet line, and the agent hears it moved
  await newCanvas(page, 'E2E Agents Two');
  await message.fill('Same here?');
  await message.press('Enter');
  await expect(chat.getByText('On E2E Agents Two')).toBeVisible();
  const again = (await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: Req[] };
  expect(again.requests[0]).toMatchObject({ moved: { from: { title: 'E2E Agents' }, to: { title: 'E2E Agents Two' } }, canvas: { title: 'E2E Agents Two' } });

  // It asks back with choices: buttons under its question; a pick is my next message, from this canvas
  expect((await request.post(`/api/v1/requests/${chatId}/reply`, { headers: auth, data: { text: 'Which layout?', options: ['Columns', 'Rows'] } })).status()).toBe(201);
  const offered = chat.getByRole('group', { name: `Answers ${AGENT} offers` });
  await expect(offered.getByRole('button')).toHaveText(['Columns', 'Rows']);
  await expect(message).toHaveAttribute('placeholder', 'Or write your own answer');
  await offered.getByRole('button', { name: 'Rows' }).click();
  await expect(offered).toHaveCount(0);
  const afterPick = (await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: (Req & { chat: { options?: string[] }[] })[] };
  expect(afterPick.requests[0]).toMatchObject({ message: 'Rows', canvas: { title: 'E2E Agents Two' } });
  expect(afterPick.requests[0]!.chat.at(-2)).toMatchObject({ text: 'Which layout?', options: ['Columns', 'Rows'] });
  // Nothing pops up over an answer: no Add as comment, no tooltip
  await chat.getByText('Done: it is 24 now.').hover();
  await expect(chat.getByRole('button', { name: 'Add as comment' })).toHaveCount(0);
  await expect(chat.locator('.chat-group [title]')).toHaveCount(0);

  // A step that needs approval: Approve once or Decline in the chat, and the agent hears the answer
  await request.get('/api/v1/requests/wait?timeout=0', { headers: auth });
  const asked = (await (await request.post('/api/v1/approvals', { headers: auth, data: { tool_name: 'mcp__plugin_lanka_lanka__create_canvas', tool_input: { title: 'Payments' } } })).json()) as { id: string };
  const card = chat.getByRole('group', { name: `${AGENT} asks to use Lanka: create_canvas` });
  await expect(card).toContainText('{"title":"Payments"}');
  await expect(card).toContainText('Canvas approval');
  await expect(card.getByRole('button', { name: 'Decline' })).toBeVisible();
  await expect(card).toBeInViewport();
  await message.fill('Save this draft');
  await card.getByRole('button', { name: 'Approve once' }).click();
  // Answered, it's one line saying so, which opens to what it asked
  await expect(card).toHaveCount(0);
  const allowed = chat.getByRole('button', { name: /^Allowed Lanka: create_canvas/ });
  await expect(allowed).toBeVisible();
  await allowed.click();
  await expect(chat.locator('.chat-approval-row pre')).toHaveText('{"title":"Payments"}');
  expect(await (await request.get(`/api/v1/approvals/${asked.id}?wait=0`, { headers: auth })).json()).toEqual({ state: 'allowed' });

  await expect(message).toHaveValue('Save this draft');
  const second = await (await request.post('/api/v1/approvals', { headers: auth, data: { tool_name: 'Bash', tool_input: { command: 'echo hello\u202e' } } })).json();
  const next = chat.getByRole('group', { name: `${AGENT} asks to use Bash` });
  await expect(next).toContainText('Command approval');
  await expect(next).toContainText('U+202E');
  await next.getByRole('button', { name: 'Decline' }).click();
  await expect(chat.getByRole('button', { name: /^Denied Bash/ })).toBeVisible();
  expect(await (await request.get(`/api/v1/approvals/${second.id}?wait=0`, { headers: auth })).json()).toEqual({ state: 'denied' });
  await expect(message).toHaveValue('Save this draft');

  // New chat: a row of its own; the old chat keeps its row
  const budgetRow = list.locator('.msg-li').filter({ hasText: AGENT }).filter({ hasText: 'Double the budget' });
  await expect(budgetRow).toBeVisible();
  await list.getByRole('button', { name: 'New chat', exact: true }).click();
  await expect(list.locator('.msg-row').filter({ hasText: /^New chat/ }).filter({ hasText: AGENT })).toHaveAttribute('aria-current', 'true');
  // Just the chat: no words about it, and what's extra behind the + (closed in a new chat: the old one keeps its own)
  await expect(chat.locator('.ask-intro')).toHaveCount(0);
  await expect(chat.getByRole('button', { name: 'Pick area' })).toHaveCount(0);
  await expect(chat.getByRole('textbox')).toHaveAttribute('placeholder', 'Ask anything');
  // The window is wide here: the list stands beside the chat, with no Back
  await expect(chat.getByRole('button', { name: 'Back to the list' })).toHaveCount(0);
  // Archiving the old chat's row folds it under Archived chats
  await budgetRow.getByRole('button', { name: 'Archive Double the budget' }).click();
  await expect(list.locator('.ask-archived').getByRole('button', { name: new RegExp(AGENT), includeHidden: true })).toHaveCount(1);
});

test('Cancel reply preserves the draft, rejects late answers and keeps the same chat usable', async ({ page, request }) => {
  const name = `E2E cancel ${TAG}`;
  await page.goto('/');
  const { auth } = await ownAgent(page, name);
  await newCanvas(page, 'E2E Cancel');
  await clickCanvas(page);
  await openAgents(page);
  await page.getByRole('navigation', { name: 'Chats and asks' }).getByRole('button', { name: 'New chat', exact: true }).click();
  const chat = page.getByRole('region', { name: `Chat with ${name}` });
  const box = chat.getByLabel(`Message to ${name}`);
  const cancel = chat.getByRole('button', { name: 'Cancel reply' });
  const pending = async () => (await (await request.get('/api/v1/requests/wait?timeout=0', { headers: auth })).json() as { requests: { id: string; message: string }[] }).requests;
  const reply = (id: string, text: string) => request.post(`/api/v1/requests/${id}/reply`, { headers: auth, data: { text } });
  await expect(cancel).toHaveCount(0);
  await box.fill('First request');
  await box.press('Enter');
  await expect(cancel).toBeVisible();
  const [first] = await pending();
  await box.fill('New question');
  await cancel.click();
  await expect(chat.locator('.chat-time')).toContainText('cancelled');
  await expect(cancel).toHaveCount(0);
  await expect(box).toHaveValue('New question');
  await expect(chat.locator('.reply-phrase')).toHaveCount(0);
  expect(await pending()).toEqual([]);
  expect((await reply(first!.id, 'Late answer')).ok()).toBe(false);
  await box.press('Enter');
  await expect(cancel).toBeVisible();
  const [second] = await pending();
  expect(second!.message).toBe('New question');
  expect((await reply(first!.id, 'Still late')).ok()).toBe(false);
  expect((await reply(second!.id, 'New answer')).status()).toBe(201);
  await expect(chat.getByText('New answer', { exact: true })).toBeVisible();
  await expect(cancel).toHaveCount(0);
  await expect(chat.locator('.chat-bubble').getByText('First request', { exact: true })).toBeVisible();
  await box.fill('Cancel before pickup');
  await box.press('Enter');
  await cancel.click();
  await expect(cancel).toHaveCount(0);
  expect(await pending()).toEqual([]);
  await expect(chat.locator('.chat-time').filter({ hasText: 'cancelled' })).toHaveCount(2);
});

test('archiving a waiting chat takes it off the agent queue', async ({ page, request }) => {
  await page.goto('/');
  const { auth } = await ownAgent(page, ARCHIVE);
  await newCanvas(page, 'E2E Archive');
  await clickCanvas(page);
  await openAgents(page);
  const win = page.getByRole('region', { name: 'Assistant' });
  await win.getByRole('button', { name: new RegExp(ARCHIVE) }).click();
  const chat = page.getByRole('region', { name: `Chat with ${ARCHIVE}` });
  await chat.getByLabel(`Message to ${ARCHIVE}`).fill('Anyone there?');
  await chat.getByLabel(`Message to ${ARCHIVE}`).press('Enter');
  await expect(chat.locator('.reply-phrase').filter({ hasText: 'Waiting for agent' })).toBeVisible();
  expect(((await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: unknown[] }).requests).toHaveLength(1);
  await win.locator('.msg-li').filter({ hasText: ARCHIVE }).getByRole('button', { name: 'Archive Anyone there?' }).click();
  const archived = win.locator('.ask-archived');
  await expect(archived.getByRole('button', { name: new RegExp(ARCHIVE), includeHidden: true })).toHaveCount(1);
  expect(((await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: unknown[] }).requests).toEqual([]);

  // Unarchive: open again in a tab, still waiting for the agent
  await archived.locator('summary').click();
  await archived.getByRole('button', { name: new RegExp(ARCHIVE) }).click();
  await chat.getByRole('button', { name: 'Unarchive' }).click();
  await expect(chat.locator('.reply-phrase').filter({ hasText: 'Waiting for agent' })).toBeVisible();
  await expect(chat.getByLabel(`Message to ${ARCHIVE}`)).toBeVisible();
  await expect(archived.getByRole('button', { name: new RegExp(ARCHIVE), includeHidden: true })).toHaveCount(0);
  expect(((await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: unknown[] }).requests).toHaveLength(1);
});

test('an earlier ask stays answerable beside the chats', async ({ page, request }) => {
  await page.goto('/');
  const made = await ownAgent(page, OLD);
  const auth = made.auth;
  await newCanvas(page, 'E2E Old Ask');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  await page.evaluate(
    ({ canvasId, tokenId }) =>
      fetch(`/api/canvases/${canvasId}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Old question', ask: { tokenId } }) }),
    { canvasId, tokenId: made.id },
  );
  const { requests } = (await (await request.get('/api/v1/requests/wait?timeout=0', { headers: auth })).json()) as { requests: { id: string }[] };
  expect((await request.post(`/api/v1/requests/${requests[0]!.id}/reply`, { headers: auth, data: { text: 'Old answer' } })).status()).toBe(201);

  await clickCanvas(page);
  await openAgents(page);
  const win = page.getByRole('region', { name: 'Assistant' });
  const row = win.getByRole('button', { name: /Old question/ }).filter({ hasText: OLD });
  await expect(row).toContainText('Answered');
  await row.click();
  const thread = win.getByRole('region', { name: 'Ask: Old question' });
  await expect(thread.getByText('Old answer')).toBeVisible();
  await thread.getByLabel('Reply').fill('One more');
  await thread.getByLabel('Reply').press('Enter');
  await expect(row).toContainText('Waiting');
  const again = (await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: { id: string; conversation: { text: string }[] }[] };
  expect(again.requests.map((r) => [r.id, r.conversation.at(-1)?.text])).toEqual([[requests[0]!.id, 'One more']]);
  await thread.getByRole('button', { name: 'Resolve' }).click();
  await expect(row).toContainText('Resolved');
});
