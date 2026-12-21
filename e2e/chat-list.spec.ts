// The Assistant's chat list (agents/AskList.tsx, front-chat.ts remembers the chat in front) and a turn as initd shows it (agents/ChatTurn.tsx):
// the list is the only switcher: New chat (its top) adds a row and opens an empty chat, the old one keeps its row; ↑ ↓ move along the rows and Enter
// opens one; the chat in front is remembered; archiving a row folds its chat under Archived chats; an answer's steps fold into one line that
// opens. A run's steps come from Lanka's own Claude Code, which tests never start: the answer's run facts are stood in for here.

import { randomBytes } from 'node:crypto';
import type { AgentChatSummary } from '../packages/core/src/api.ts';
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

  const line = chat.getByRole('button', { name: 'Worked for 2m 45s · Step failed' });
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

test('Direct write and Web search apply to one message and Shift-Tab toggles edit mode', async ({ page, request }) => {
  const AGENT = `E2E edit agent ${TAG}`;
  await page.goto('/');
  const { auth } = await ownAgent(page, AGENT);
  await newCanvas(page, 'E2E edit mode');
  await clickCanvas(page);
  await openAgents(page);
  await page.getByRole('navigation', { name: 'Chats and asks' }).getByRole('button', { name: 'New chat', exact: true }).click();
  const chat = page.getByRole('region', { name: `Chat with ${AGENT}` });
  const box = chat.getByLabel(`Message to ${AGENT}`);
  const mode = chat.getByRole('button', { name: /Propose|Direct write|Read only/ });
  await expect(mode).toHaveText('Propose');
  await mode.click();
  const access = chat.getByRole('menu', { name: 'Canvas access' });
  await expect(access.getByRole('menuitemradio', { name: /^Propose/ })).toBeChecked();
  await page.keyboard.press('ArrowRight');
  await expect(access.getByRole('menuitemradio', { name: /^Direct write/ })).toBeFocused();
  await expect(access.locator('.chat-access-preview')).toContainText('next message only');
  await expect(mode).toHaveText('Propose');
  await access.getByRole('menuitemradio', { name: /^Direct write/ }).click();
  await expect(mode).toHaveText('Direct write');
  await mode.click();
  await access.getByRole('menuitemradio', { name: /^Propose/ }).click();
  const search = chat.getByRole('button', { name: 'Web search', exact: true });
  await expect(search).toHaveAttribute('aria-pressed', 'false');
  await search.click();
  await expect(search).toHaveAttribute('aria-pressed', 'true');
  await box.fill('Rework the checkout');
  await box.press('Shift+Tab');
  await expect(mode).toHaveText('Direct write');
  await box.press('Shift+Tab');
  await expect(mode).toHaveText('Propose');
  await box.press('Shift+Tab');
  await box.press('Enter');
  await expect(mode).toHaveText('Propose');
  await expect(search).toHaveAttribute('aria-pressed', 'false');
  await expect(chat.locator('.chat-group.is-mine .chat-time')).toContainText('direct write');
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
  await request.post(`/api/v1/requests/${next!.id}/reply`, { headers: auth, data: { text: 'Done' } });
  await mode.press('ArrowDown');
  await page.keyboard.press('Home');
  await expect(access.getByRole('menuitemradio', { name: /^Read only/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(mode).toHaveText('Read only');
  await box.fill('Just explain this');
  await box.press('Enter');
  await expect.poll(async () => (await pending())[0]?.editMode).toBe('read-only');
  await expect(mode).toHaveText('Read only');
  await expect(chat.locator('.chat-group.is-mine .chat-time').last()).toContainText('read only');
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
  const note = await (await request.post(`/api/v1/canvases/${draft.id}/notes`, { headers, data: { text: '# Windows installer\n\n**Ready**\n\n- Check the release' } })).json();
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
  await expect(first.locator('h1')).toHaveText('Windows installer');
  await expect(first.locator('.proposal-words strong')).toHaveText('Ready');
  await expect(first.locator('li')).toHaveText('Check the release');
  await first.getByRole('checkbox').click({ trial: true, timeout: 2500 });
  await preview.getByRole('button', { name: 'Next suggestion' }).click();
  await preview.locator('.proposal-note').filter({ hasText: 'Mac installer' }).getByRole('checkbox').uncheck();
  await preview.getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(preview.getByRole('checkbox', { name: /Include Mac installer/ })).not.toBeChecked();
  const windows = preview.locator('.proposal-group').filter({ hasText: 'Windows installer' });
  await expect(windows.locator('.proposal-formatted h1')).toHaveText('Windows installer');
  await windows.getByText('Compare Markdown').click();
  await expect(windows.locator('.proposal-lines.is-add')).toContainText('Windows installer');
  await windows.locator('.proposal-fold').click();
  await expect(windows.locator('.proposal-lines')).toHaveCount(0);
  await windows.locator('.proposal-fold').click();
  await windows.getByTitle('Edit suggestion').click();
  await windows.getByLabel('Suggested Markdown').fill('Windows installer ready');
  await preview.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(preview.locator('.proposal-stage')).toContainText('Windows installer ready');
  await page.setViewportSize({ width: 580, height: 680 });
  await expect(preview.getByRole('heading').getByText(/Personal/)).toBeVisible({ timeout: 2000 });
  await expect(page.getByRole('link', { name: title })).toHaveCount(0);
  expect((await page.request.get(`/api/v1/canvases/${draft.id}`)).status()).toBe(404);
  await preview.getByRole('button', { name: 'Publish canvas' }).click();
  await expect(page.getByRole('banner').getByRole('textbox')).toHaveValue(title);
  await expect(page.getByRole('group', { name: 'Note: Windows installer ready' })).toContainText('Planned');
  await expect(page.getByRole('button', { name: /Review new canvas/ })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Note: Mac installer' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review changes' })).toBeVisible();
});

test('chapter marks preview a turn, support keyboard navigation and keep the reading position on a new reply', async ({ page, request }) => {
  const name = `E2E chapters ${TAG}`;
  await page.goto('/');
  const { auth } = await ownAgent(page, name);
  await newCanvas(page, 'E2E Chapters');
  await clickCanvas(page);
  await openAgents(page);
  await newChat(page).click();
  const chat = page.getByRole('region', { name: `Chat with ${name}` });
  const input = chat.getByLabel(`Message to ${name}`);
  const marks = chat.getByRole('navigation', { name: 'Conversation chapters' });
  const history = chat.locator('.chat-scroll');
  const reply = async (text: string) => {
    const { requests } = await (await request.get('/api/v1/requests', { headers: auth })).json();
    expect((await request.post(`/api/v1/requests/${requests[0].id}/reply`, { headers: auth, data: { text } })).ok()).toBe(true);
  };
  for (let i = 1; i <= 4; i++) {
    await input.fill(`Check release ${i}`);
    await input.press('Enter');
    await expect(chat.locator('.is-mine').last()).toContainText(`Check release ${i}`);
    if (i === 1) await expect(marks).toHaveCount(0);
    if (i === 4) break;
    await reply(`**Release ${i}** is ready.\n\n- Review\n  - Mobile\n  - Desktop\n- Publish\n\n${'One more paragraph.\n\n'.repeat(6)}`);
    await expect(chat.locator('.is-agent strong').last()).toHaveText(`Release ${i}`);
  }
  await expect(marks.getByRole('button')).toHaveCount(4);
  const first = marks.getByRole('button').first();
  const last = marks.getByRole('button').last();
  await expect(last).toHaveAttribute('aria-current', 'location');
  await first.hover();
  const preview = chat.getByRole('tooltip');
  await expect(preview).toContainText('Check release 1');
  await expect(preview).toContainText('Release 1 is ready.');
  await first.click();
  await expect(preview).toHaveCount(0);
  await expect.poll(() => history.evaluate(el => el.scrollTop)).toBeLessThan(20);
  await expect(first).toHaveAttribute('aria-current', 'location');
  await reply('Finished while reading.');
  await expect(chat.getByText('Finished while reading.')).toBeVisible();
  expect(await history.evaluate(el => el.scrollTop)).toBeLessThan(20);
  await first.focus();
  await first.press('ArrowDown');
  await expect(preview).toContainText('Check release 2');
  await page.keyboard.press('End');
  await expect(last).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(last).toHaveAttribute('aria-current', 'location');
  await expect(chat.getByText('Finished while reading.')).toBeInViewport();
});

test('the sessions toggle follows other chats on the same agent through pickup, approval and reply', async ({ page, request }) => {
  const name = 'E2E toggle ' + TAG;
  await page.goto('/');
  const { id, auth } = await ownAgent(page, name);
  // Exclude other tests' chats from the counts. Only the local CLI's live activity is simulated.
  await page.route('**/api/agent-chats', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const { chats } = await response.json() as { chats: AgentChatSummary[] };
    const mine = chats.filter((chat) => chat.tokenId === id);
    for (const chat of mine) {
      if (chat.picked) chat.progress = { startedAt: new Date(Date.now() - 15000).toISOString(), activity: 'Reading canvas' };
    }
    await route.fulfill({ response, json: { chats: mine } });
  });
  const region = await openAgents(page);
  const message = region.getByLabel('Message to ' + name);
  const toggle = region.getByRole('button', { name: /^(Collapse|Expand) sessions$/ });
  const mark = toggle.locator('.session-mark');
  await newChat(page).click();
  await message.fill('Plan the release');
  await message.press('Enter');
  await expect(chatRow(page, 'Plan the release', name)).toContainText('Queued');
  await expect(mark).toHaveCount(0);
  await newChat(page).click();
  await expect(mark).toHaveAttribute('data-state', 'queued');
  await chatRow(page, 'Plan the release', name).click();
  await expect(mark).toHaveCount(0);
  await chatRow(page, /^New chat/, name).click();
  await region.getByLabel('Filter chats and asks').fill('Hidden by this filter');
  await toggle.click();
  await expect(toggle).toHaveAccessibleName('Expand sessions');
  await expect(mark).toHaveAttribute('data-state', 'queued');
  const { requests } = await (await request.get('/api/v1/requests/wait?timeout=0', { headers: auth })).json() as { requests: { id: string }[] };
  await expect(mark).toHaveAttribute('data-state', 'working');
  // Clicking dismisses the tooltip until the pointer comes back.
  await page.mouse.move(1, 1);
  await toggle.hover();
  const tip = page.getByRole('tooltip');
  await expect(tip).toContainText('Plan the release');
  await expect(tip).toContainText('Reading canvas');
  await expect(tip).toContainText(/\d+s/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await request.post('/api/v1/requests/' + requests[0]!.id + '/reply', { headers: auth, data: { text: 'Ready to review.' } });
  await expect(mark).toHaveAttribute('data-state', 'answered');
  await toggle.click();
  await region.getByLabel('Filter chats and asks').fill('');
  await chatRow(page, 'Plan the release', name).click();
  await expect(region.getByText('Ready to review.')).toBeVisible();
  await expect(mark).toHaveCount(0);

  // The approval belongs to the newest (empty) chat, even without a pending user message.
  await request.post('/api/v1/approvals', { headers: auth, data: { tool_name: 'Bash', tool_input: { command: 'ls' } } });
  await expect(mark).toHaveAttribute('data-state', 'attention');
  await expect(chatRow(page, /^New chat/, name)).toContainText('Needs you');
  await toggle.click();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(toggle).toBeFocused();
  await expect(tip).toContainText('Approval needed');
  await toggle.press('Enter');
  await chatRow(page, /^New chat/, name).click();
  await expect(mark).toHaveCount(0);
  await region.getByRole('button', { name: 'Approve once' }).click();
  await chatRow(page, 'Plan the release', name).click();
  await expect(mark).toHaveCount(0);

  // The number counts only working sessions. An approval always takes precedence.
  await message.fill('Review the plan');
  await message.press('Enter');
  await expect(chatRow(page, 'Plan the release', name)).toContainText('Queued');
  await chatRow(page, /^New chat/, name).click();
  await message.fill('Check the docs');
  await message.press('Enter');
  await expect(chatRow(page, 'Check the docs', name)).toContainText('Queued');
  await newChat(page).click();
  await request.get('/api/v1/requests/wait?timeout=0', { headers: auth });
  await expect(toggle).toHaveAttribute('aria-description', 'Working (1), Queued (1)');
  await request.get('/api/v1/requests/wait?timeout=0', { headers: auth });
  await expect(mark).toHaveText('2');
  await expect(toggle).toHaveAttribute('aria-description', 'Working (2)');
  await request.post('/api/v1/approvals', { headers: auth, data: { tool_name: 'Bash', tool_input: { command: 'pwd' } } });
  await chatRow(page, 'Check the docs', name).click();
  await expect(mark).toHaveAttribute('data-state', 'attention');
  await expect(toggle).toHaveAttribute('aria-description', 'Needs you (1), Working (1)');
});
