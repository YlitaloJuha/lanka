// The Assistant's chat list (agents/AskList.tsx, front-chat.ts remembers the chat in front) and a turn as initd shows it (agents/ChatTurn.tsx):
// the list is the only switcher: New chat (its top) adds a row and opens an empty chat, the old one keeps its row; ↑ ↓ move along the rows and Enter
// opens one; the chat in front is remembered; archiving a row folds its chat under Archived chats; an answer's steps fold into one line that
// opens. A run's steps come from Lanka's own Claude Code, which tests never start: the answer's run facts are stood in for here.

import { randomBytes } from 'node:crypto';
import { expect, test } from './test.ts';
import { chatRow, clickCanvas, newCanvas, newChat, openAgents, ownAgent, stateOf, widePanel } from './people.ts';

test.use({ storageState: stateOf('ann') });
test.beforeEach(({ page }) => widePanel(page));

const TAG = randomBytes(3).toString('hex');

test('New chat adds a row and an empty chat; the list switches with keys, remembers the chat in front, and archives to Archived', async ({ page, request }) => {
  const AGENT = `E2E list agent ${TAG}`;
  await page.goto('/');
  const { auth } = await ownAgent(page, AGENT);
  await newCanvas(page, 'E2E Chat list');
  await clickCanvas(page);
  const region = await openAgents(page);
  await newChat(page).click();
  const chat = page.getByRole('region', { name: `Chat with ${AGENT}` });
  await chat.getByLabel(`Message to ${AGENT}`).fill('Sketch the sync flow');
  await chat.getByLabel(`Message to ${AGENT}`).press('Enter');
  await expect(chatRow(page, 'Sketch the sync flow', AGENT)).toHaveAttribute('aria-current', 'true');
  const [first] = ((await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: { id: string }[] }).requests;
  await request.post(`/api/v1/requests/${first!.id}/reply`, { headers: auth, data: { text: 'Here is the flow.' } });
  await expect(chat.getByText('Here is the flow.')).toBeVisible();
  // No tabs and no header bar: the list is the switcher
  await expect(page.getByRole('tablist', { name: 'Open chats' })).toHaveCount(0);
  await expect(region.getByRole('heading', { name: 'Assistant' })).toHaveCount(0);

  // New chat: a new empty chat in front; the old chat keeps its row
  await newChat(page).click();
  await expect(chatRow(page, /^New chat/, AGENT)).toHaveAttribute('aria-current', 'true');
  await expect(chatRow(page, 'Sketch the sync flow', AGENT)).toBeVisible();
  await expect(chat.getByText('Here is the flow.')).toHaveCount(0);
  await expect(chat.locator('.chat-group')).toHaveCount(0);
  await expect(chat.getByLabel(`Message to ${AGENT}`)).toHaveValue('');
  await chat.getByLabel(`Message to ${AGENT}`).fill('Plan the offline case');
  await chat.getByLabel(`Message to ${AGENT}`).press('Enter');
  await expect(chatRow(page, 'Plan the offline case', AGENT)).toHaveAttribute('aria-current', 'true');
  // Both are open for the agent: two chats, two requests
  await expect.poll(async () => ((await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: unknown[] }).requests.length).toBe(1);

  // ↑ ↓ move between the filter and the rows, Enter opens the row in focus
  const filter = page.getByLabel('Filter chats and asks');
  await filter.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.msg-list .msg-row').first()).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(filter).toBeFocused();
  await chatRow(page, 'Sketch the sync flow', AGENT).focus();
  await page.keyboard.press('Enter');
  await expect(chatRow(page, 'Sketch the sync flow', AGENT)).toHaveAttribute('aria-current', 'true');
  await expect(chat.getByText('Here is the flow.')).toBeVisible();

  // Remembered in my own doc: after a reload, the same chat in front
  await page.reload();
  await openAgents(page);
  await expect(chatRow(page, 'Sketch the sync flow', AGENT)).toHaveAttribute('aria-current', 'true');
  await expect(chat.getByText('Here is the flow.')).toBeVisible();

  // Archiving a row folds its chat under Archived chats, and takes it off the agent's queue
  const list = page.getByRole('navigation', { name: 'Chats and asks' });
  await list.locator('.msg-li').filter({ hasText: AGENT }).filter({ hasText: 'Plan the offline case' }).getByRole('button', { name: /^Archive/ }).click();
  await expect(chatRow(page, 'Plan the offline case', AGENT).locator('visible=true')).toHaveCount(0);
  await expect(list.locator('.ask-archived').getByRole('button', { name: /Plan the offline case/, includeHidden: true })).toHaveCount(1);
  await expect.poll(async () => ((await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: unknown[] }).requests.length).toBe(0);
});

test('an answer’s steps fold into one line that opens; its footer and the notes it changed show under it', async ({ page, request }) => {
  const AGENT = `E2E steps agent ${TAG}`;
  await page.goto('/');
  const { auth } = await ownAgent(page, AGENT);
  await newCanvas(page, 'E2E Steps');
  await clickCanvas(page);
  await openAgents(page);
  await page.getByRole('navigation', { name: 'Chats and asks' }).getByRole('button', { name: 'New chat', exact: true }).click();
  const chat = page.getByRole('region', { name: `Chat with ${AGENT}` });
  await chat.getByLabel(`Message to ${AGENT}`).fill('Add the offline case');
  await chat.getByLabel(`Message to ${AGENT}`).press('Enter');
  const [ask] = ((await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: { id: string }[] }).requests;
  // The run behind the answer, as Lanka's own Claude Code reports it
  const run = {
    ms: 165_000,
    costUsd: 0.06,
    tokens: 119_000,
    model: 'claude-opus-5-5',
    steps: [
      { tool: 'Lanka: read_canvas', target: 'E2E Steps' },
      { tool: 'Lanka: edit_note', target: 'Sync flow' },
      { tool: 'Lanka: add_note', target: 'Offline case', failed: true },
    ],
    changes: [{ kind: 'note', name: 'Sync flow', added: 12, removed: 3 }],
  };
  await page.route(`**/api/agent-chats/${ask!.id}`, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { messages: { byAgent?: boolean }[] };
    await route.fulfill({ response: res, json: { ...body, messages: body.messages.map((m) => (m.byAgent ? { ...m, run } : m)) } });
  });
  await request.post(`/api/v1/requests/${ask!.id}/reply`, { headers: auth, data: { text: 'Added it to Sync flow.' } });
  await expect(chat.getByText('Added it to Sync flow.')).toBeVisible();

  const line = chat.getByRole('button', { name: '3 steps · 1 note · 1 failed · 2 min 45 s' });
  await expect(line).toHaveAttribute('aria-expanded', 'false');
  await expect(chat.getByRole('list', { name: 'Steps' })).toHaveCount(0);
  await line.click();
  await expect(line).toHaveAttribute('aria-expanded', 'true');
  const steps = chat.getByRole('list', { name: 'Steps' }).getByRole('listitem');
  await expect(steps).toHaveText([/Lanka: read_canvas\s*E2E Steps/, /Lanka: edit_note\s*Sync flow/, /Lanka: add_note\s*Offline case/]);
  await expect(steps.nth(2).getByLabel('Failed')).toBeVisible();
  await line.click();
  await expect(chat.getByRole('list', { name: 'Steps' })).toHaveCount(0);

  // The footer: time · duration · cost; the card: what it changed, lines added and removed
  await expect(chat.locator('.chat-group:not(.is-mine) .chat-time')).toHaveText(/^\d\d:\d\d · 2 min 45 s · \$0\.06$/);
  const card = chat.getByRole('region', { name: '1 note changed' });
  await expect(card).toContainText('Sync flow');
  await expect(card.getByLabel('12 lines added, 3 removed').first()).toBeVisible();
});

test('Direct edit and Web search apply to one message and Shift-Tab toggles edit mode', async ({ page, request }) => {
  const AGENT = `E2E edit agent ${TAG}`;
  await page.goto('/');
  const { auth } = await ownAgent(page, AGENT);
  await newCanvas(page, 'E2E edit mode');
  await clickCanvas(page);
  await openAgents(page);
  await page.getByRole('navigation', { name: 'Chats and asks' }).getByRole('button', { name: 'New chat', exact: true }).click();
  const chat = page.getByRole('region', { name: `Chat with ${AGENT}` });
  const box = chat.getByLabel(`Message to ${AGENT}`);
  const mode = chat.getByRole('button', { name: /Suggest edits|Direct edit/ });
  await expect(mode).toHaveText('Suggest edits');
  await mode.click();
  await expect(mode).toHaveText('Direct edit');
  await mode.click();
  const search = chat.getByRole('button', { name: 'Web search', exact: true });
  await expect(search).toHaveAttribute('aria-pressed', 'false');
  await search.click();
  await expect(search).toHaveAttribute('aria-pressed', 'true');
  await box.fill('Rework the checkout');
  await box.press('Shift+Tab');
  await expect(mode).toHaveText('Direct edit');
  await box.press('Shift+Tab');
  await expect(mode).toHaveText('Suggest edits');
  await box.press('Shift+Tab');
  await box.press('Enter');
  await expect(mode).toHaveText('Suggest edits');
  await expect(search).toHaveAttribute('aria-pressed', 'false');
  await expect(chat.locator('.chat-group.is-mine .chat-time')).toContainText('direct edit');
  await expect(chat.locator('.chat-group.is-mine .chat-time')).toContainText('web search');
  const pending = async () => (await (await request.get('/api/v1/requests', { headers: auth })).json() as {
    requests: { id: string; message: string; editMode: string; webSearch?: boolean }[];
  }).requests;
  const [ask] = await pending();
  expect(ask).toMatchObject({ message: 'Rework the checkout', editMode: 'direct', webSearch: true });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="teal"/></svg>';
  await page.route('**/api/image**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: svg }));
  const text = '[Publisher](https://example.org/brand)\n\n![Original artwork](https://example.org/brand.png)\n\n[![Badge](https://example.org/badge.png)](https://example.org/about)';
  const pictures = [{ name: 'chart.svg', alt: 'Chart', svg }];
  expect((await request.post(`/api/v1/requests/${ask!.id}/reply`, { headers: auth, data: { text, pictures } })).status()).toBe(201);
  await expect(chat.getByRole('link', { name: 'Publisher' })).toHaveAttribute('href', 'https://example.org/brand');
  const artwork = chat.getByRole('img', { name: 'Original artwork' });
  await expect(artwork).toHaveAttribute('src', '/api/image?u=https%3A%2F%2Fexample.org%2Fbrand.png');
  await artwork.scrollIntoViewIfNeeded();
  await expect(artwork).toHaveJSProperty('naturalWidth', 512);
  expect((await artwork.boundingBox())!.height).toBeLessThanOrEqual(100);
  const open = chat.getByRole('button', { name: 'Open picture: Original artwork' });
  await expect(chat.getByRole('link', { name: 'Source' })).toHaveAttribute('href', 'https://example.org/about');
  await expect(chat.getByRole('button', { name: 'Open picture: Badge' })).toBeVisible();
  await open.click();
  const viewer = page.getByRole('dialog', { name: 'Picture', exact: true });
  const large = viewer.getByRole('img', { name: 'Original artwork' });
  await expect(large).toHaveAttribute('src', '/api/image?u=https%3A%2F%2Fexample.org%2Fbrand.png');
  await expect(large).toHaveJSProperty('naturalWidth', 512);
  expect((await large.boundingBox())!.height).toBeGreaterThan(300);
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  const attached = chat.getByRole('button', { name: /Open picture 1 of 1: Chart/ });
  await expect(attached).toHaveCSS('height', '96px');
  await attached.click();
  await expect(page.getByRole('dialog', { name: 'Picture 1 of 1' }).getByRole('link', { name: 'Download' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(attached).toBeFocused();
  await box.fill('Keep this one local');
  await box.press('Enter');
  await expect(chat.getByText('Keep this one local', { exact: true })).toBeVisible();
  const [next] = await pending();
  expect(next?.message).toBe('Keep this one local');
  expect(next?.editMode).toBe('suggest');
  expect(next?.webSearch).toBeUndefined();
});

test('publish a private canvas from chat and open the approved notes', async ({ page, request }) => {
  const agent = `E2E draft canvas ${TAG}`;
  const title = `Release notes ${TAG}`;
  await page.goto('/');
  const { auth: headers } = await ownAgent(page, agent);
  await newCanvas(page, 'E2E start a draft');
  await clickCanvas(page);
  await openAgents(page);
  await newChat(page).click();
  const box = page.getByLabel(`Message to ${agent}`);
  await box.fill('Draft a new canvas for the release notes');
  await box.press('Enter');
  const pending = async () => (await (await request.get('/api/v1/requests', { headers })).json()).requests[0];
  await expect.poll(async () => (await pending())?.editMode).toBe('suggest');
  const { id } = await pending();
  const draft = await (await request.post('/api/v1/canvases', { headers, data: { title } })).json();
  expect(draft.suggested).toBe(true);
  const note = await (await request.post(`/api/v1/canvases/${draft.id}/notes`, { headers, data: { text: 'Windows installer' } })).json();
  expect(note.suggested).toBe(true);
  const overlap = await request.post(`/api/v1/canvases/${draft.id}/notes`, { headers, data: { text: 'Mac installer', x: note.x, y: note.y } });
  expect((await overlap.json()).suggested).toBe(true);
  expect((await request.patch(`/api/v1/canvases/${draft.id}/notes/${note.id}`, { headers, data: { state: 'planned' } })).ok()).toBe(true);
  expect((await request.post(`/api/v1/requests/${id}/reply`, { headers, data: { text: 'Review the draft.' } })).ok()).toBe(true);
  await page.getByRole('button', { name: /Review new canvas/ }).click();
  const preview = page.getByRole('dialog', { name: 'Review suggestions' });
  await expect(preview).toContainText('Windows installer');
  await expect(preview).toContainText('planned');
  await preview.getByRole('button', { name: 'Next suggestion' }).click();
  const first = preview.locator('.proposal-note').filter({ hasText: 'Windows installer' });
  await first.getByRole('checkbox').click({ trial: true, timeout: 2500 });
  await preview.getByRole('button', { name: 'Next suggestion' }).click();
  await preview.locator('.proposal-note').filter({ hasText: 'Mac installer' }).getByRole('checkbox').uncheck();
  await page.setViewportSize({ width: 580, height: 680 });
  await expect(preview.getByRole('heading').getByText(/Personal/)).toBeVisible({ timeout: 2000 });
  await expect(page.getByRole('link', { name: title })).toHaveCount(0);
  expect((await page.request.get(`/api/v1/canvases/${draft.id}`)).status()).toBe(404);
  await preview.getByRole('button', { name: 'Publish canvas' }).click();
  await expect(page.getByRole('banner').getByRole('textbox')).toHaveValue(title);
  await expect(page.getByRole('group', { name: 'Note: Windows installer' })).toContainText('Planned');
  await expect(page.getByRole('button', { name: /Review new canvas/ })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Note: Mac installer' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review changes' })).toBeVisible();
});
