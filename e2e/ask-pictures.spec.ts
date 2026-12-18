// Pictures in agent chats: pick, paste and draw the focus in the chat's composer, limits before upload, thumbnails in
// the chat, the viewer (← →, Esc back to the thumbnail), removal, what the agent gets, and that nobody else on the
// canvas sees them.

import { crc32, deflateSync } from 'node:zlib';
import type { Locator } from '@playwright/test';
import sharp from 'sharp';
import { expect, test } from './test.ts';
import { addNote, newCanvas, newChat, openAgents, ownAgent, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

/** A solid 64 × 40 RGB PNG. */
function png(r: number, g: number, b: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(64, 0);
  head.writeUInt32BE(40, 4);
  head[8] = 8;
  head[9] = 2;
  const row = Buffer.from([0, ...Array.from({ length: 64 }, () => [r, g, b]).flat()]);
  const pixels = Buffer.concat(Array.from({ length: 40 }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

async function pastePicture(message: Locator, image: Buffer) {
  await message.evaluate((el, b64) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'image.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, image.toString('base64'));
}

test('pictures go with a chat message, show in the chat, and reach only the agent', async ({ page, request }) => {
  await page.goto('/');
  const { token } = await ownAgent(page, 'Picture agent');
  await newCanvas(page, 'E2E Pictures');
  await addNote(page, 'Checkout totals');
  await page.getByRole('group', { name: 'Note: Checkout totals' }).locator('.lk-node-title').click();
  await page.getByRole('button', { name: 'Ask the assistant about the selection' }).click();
  const chat = page.getByRole('region', { name: 'Chat with Picture agent' });
  const message = chat.getByLabel('Message to Picture agent');

  await chat.getByRole('button', { name: 'Point at part of the canvas, or add a picture' }).click();
  // Add picture: an SVG is refused before it uploads; a PNG becomes a chip
  const picker = chat.locator('input[type="file"]');
  await picker.setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
  await expect(chat.getByRole('alert')).toContainText('logo.svg: pictures can be PNG, JPEG, WebP or GIF');
  await picker.setInputFiles({ name: 'red.png', mimeType: 'image/png', buffer: png(220, 50, 50) });
  const chips = chat.getByRole('list', { name: 'Pictures to send' });
  await expect(chips.getByRole('listitem')).toHaveCount(1);

  // A draft survives the panel closing and opening again
  await message.fill('Draft to keep');
  await page.getByRole('button', { name: 'Close the Assistant' }).click();
  await expect(message).toHaveCount(0);
  await openAgents(page);
  await expect(message).toHaveValue('Draft to keep');
  await expect(chips.getByRole('listitem')).toHaveCount(1);
  await message.fill('');
  await expect(chips.getByText('64 × 40')).toBeVisible();
  await chat.getByLabel('Description of picture 1, for screen readers and the agent').fill('Red totals');

  // Paste one
  await pastePicture(message, png(50, 50, 220));
  await expect(chips.getByRole('listitem')).toHaveCount(2);

  // Picture ▾ → The focus: the selected note, drawn
  await chat.getByRole('button', { name: 'Picture', exact: true }).click();
  await page.getByRole('menuitem', { name: 'The focus' }).click();
  await expect(chips.getByRole('listitem')).toHaveCount(3);
  await expect(chat.getByLabel('Description of picture 3, for screen readers and the agent')).toHaveValue('The focus on the canvas (1 note)');
  await expect(chat.getByText('Pictures go to your agent with your message · 3 of 4')).toBeVisible();
  await expect(chat.getByText('Uploading…')).toHaveCount(0);

  await message.fill('What is wrong with these totals?');
  await message.press('Enter');
  const first = chat.getByRole('button', { name: 'Open picture 1 of 3: Red totals' });
  await expect(first).toBeVisible();
  await expect(chat.getByRole('button', { name: 'Open picture 2 of 3 from Ann Admin' })).toBeVisible();

  // The agent sees them listed, then the bytes
  const auth = { authorization: `Bearer ${token}` };
  type Req = { id: string; chat: { pictures?: { id: string; n: number; alt?: string; url: string; width: number }[] }[] };
  const { requests } = (await (await request.get('/api/v1/requests', { headers: auth })).json()) as { requests: Req[] };
  const pics = requests[0]!.chat[0]!.pictures!;
  expect(pics.map((p) => [p.n, p.alt ?? null])).toEqual([
    [1, 'Red totals'],
    [2, null],
    [3, 'The focus on the canvas (1 note)'],
  ]);
  const bytes = await request.get(new URL(pics[0]!.url).pathname, { headers: auth });
  expect(bytes.headers()['content-type']).toBe('image/webp');
  expect(bytes.headers()['x-content-type-options']).toBe('nosniff');

  // The viewer: ← → move, Esc goes back to the thumbnail
  await first.click();
  await expect(page.getByRole('dialog', { name: 'Picture 1 of 3' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('dialog', { name: 'Picture 2 of 3' })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  const viewer = page.getByRole('dialog', { name: 'Picture 3 of 3' });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole('link', { name: 'Download' })).toHaveAttribute('download', 'focus.webp');
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(first).toBeFocused();

  // Remove one of mine
  await chat.getByRole('button', { name: /^Open picture 3 of 3/ }).click();
  await page.getByRole('dialog', { name: 'Picture 3 of 3' }).getByRole('button', { name: 'Remove picture' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(chat.getByRole('button', { name: /^Open picture \d of 2/ })).toHaveCount(2);

  // A failed attachment leaves the request open. Drawings and images arrive with a single reply.
  const reply = `/api/v1/requests/${requests[0]!.id}/reply`;
  const picture = { name: 'totals.png', alt: 'Totals in blue', base64: png(50, 50, 220).toString('base64') };
  const other = await ownAgent(page, 'Other picture agent');
  expect((await request.post(reply, { headers: other.auth, data: { text: 'Not my chat', pictures: [picture] } })).status()).toBe(404);
  const linked = { svg: '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.org/picture.png"/></svg>' };
  expect((await request.post(reply, { headers: auth, data: { text: 'Linked', pictures: [linked] } })).status()).toBe(415);
  const bad = await request.post(reply, { headers: auth, data: { text: 'Bad picture', pictures: [picture, { base64: 'ZGF0YQ==' }] } });
  expect(bad.status()).toBe(415);
  const drawing = { name: 'chart.svg', alt: 'Rising totals', svg: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><path d="M0 50L100 0V50Z" fill="teal"/></svg>' };
  const answer = await request.post(reply, { headers: auth, data: { text: 'Here are both views.', pictures: [picture, drawing] } });
  expect(answer.status()).toBe(201);
  const { files } = (await answer.json()) as { files: { id: string }[] };
  expect(files).toHaveLength(2);
  const path = `/api/v1/requests/${requests[0]!.id}/pictures/${files[0]!.id}`;
  expect((await request.get(path, { headers: other.auth })).status()).toBe(404);
  expect((await request.get(path, { headers: auth })).headers()['content-type']).toBe('image/webp');
  await expect(chat.getByText('Bad picture')).toHaveCount(0);
  await expect(chat.getByText('Here are both views.')).toBeVisible();
  const chart = chat.getByRole('button', { name: /Open picture \d of 4: Rising totals/ });
  await expect(chart.locator('img')).toHaveJSProperty('naturalWidth', 100);
  await expect(chat.getByRole('button', { name: /Open picture \d of 4: Totals in blue/ }).locator('img')).toHaveJSProperty('naturalWidth', 64);
  await chart.click();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Download' })).toHaveAttribute('download', 'chart.webp');
  await page.keyboard.press('Escape');

  // Private to the chat: the canvas's Comments hold nothing of it
  const canvasId = new URL(page.url()).pathname.split('/').pop()!;
  const threads = await page.evaluate(async (canvasId) => ((await (await fetch(`/api/canvases/${canvasId}/comments`)).json()) as { threads: unknown[] }).threads.length, canvasId);
  expect(threads).toBe(0);

  // Limits show before anything uploads: four per message
  await picker.setInputFiles([10, 60, 110, 160, 210].map((v, i) => ({ name: `p${i}.png`, mimeType: 'image/png', buffer: png(v, v, v) })));
  await expect(chat.getByRole('alert')).toContainText('At most 4 pictures per message');
  await expect(chips.getByRole('listitem')).toHaveCount(4);
  // The next browser has its own read markers. Leave no new answers in its inbox.
  expect((await page.request.post(`/api/agent-chats/${requests[0]!.id}/archive`)).status()).toBe(204);
});

test('mark up a pasted picture, cancel, then retry saving and send the annotated image in place', async ({ page, request }) => {
  await page.goto('/');
  const { auth } = await ownAgent(page, 'Markup agent');
  await newCanvas(page, 'E2E Picture markup');
  await openAgents(page);
  await newChat(page).click();
  const message = page.getByLabel('Message to Markup agent');
  await message.fill('What happens here?');
  await pastePicture(message, await sharp(png(240, 240, 240)).resize(640, 400).png().toBuffer());
  await pastePicture(message, png(50, 50, 220));
  const chips = page.getByRole('list', { name: 'Pictures to send' });
  await expect(chips.getByText('640 × 400')).toBeVisible();
  await expect(chips.getByText('64 × 40', { exact: true })).toBeVisible();
  const description = chips.getByLabel(/Description of picture 1/);
  await description.fill('Checkout');
  const original = await chips.locator('img').first().getAttribute('src');
  const edit = chips.getByRole('button', { name: 'Mark up picture 1' });
  const editor = page.getByRole('dialog', { name: 'Mark up picture' });
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  const draw = async (tool: string) => {
    await edit.click();
    await button(tool).click();
    const canvas = editor.locator('canvas');
    await canvas.hover();
    const { x, y, width, height } = (await canvas.boundingBox())!;
    await page.mouse.move(x + width * 0.2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width * 0.8, y + height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(button('Undo')).toBeEnabled();
  };
  await draw('Pen');
  await button('Undo').click();
  await expect(button('Undo')).toBeDisabled();
  await button('Redo').click();
  await expect(button('Undo')).toBeEnabled();
  await button('Cancel').click();
  await expect(chips.locator('img').first()).toHaveAttribute('src', original!);

  await draw('Arrow');
  await page.route('**/api/canvases/*/comment-files', (route) => route.fulfill({ status: 413, json: { error: 'Upload refused' } }), { times: 1 });
  await button('Done').click();
  await expect(editor.getByRole('alert')).toContainText('Upload refused');
  await button('Done').click();
  await expect(editor).toBeHidden();
  await expect(message).toHaveValue('What happens here?');
  await expect(description).toHaveValue('Checkout');
  await expect(chips.getByRole('listitem')).toHaveCount(2);
  await message.press('Enter');
  await expect(page.getByRole('button', { name: 'Open picture 1 of 2: Checkout' })).toBeVisible();

  // Inspect the pixels returned to the agent, including the red arrow across the centre of the first image.
  type Req = { id: string; chat: { pictures: { alt?: string; width: number; url: string }[] }[] };
  const { requests } = await (await request.get('/api/v1/requests', { headers: auth })).json() as { requests: Req[] };
  const pictures = requests[0]!.chat[0]!.pictures;
  expect(pictures.map((p) => [p.width, p.alt ?? null])).toEqual([[640, 'Checkout'], [64, null]]);
  const bytes = await request.get(new URL(pictures[0]!.url).pathname, { headers: auth });
  const strip = await sharp(await bytes.body()).extract({ left: 260, top: 180, width: 120, height: 40 }).removeAlpha().raw().toBuffer();
  expect(strip.some((r, i) => i % 3 === 0 && r > strip[i + 1]! + 70 && r > strip[i + 2]! + 70)).toBe(true);
  expect((await page.request.post(`/api/agent-chats/${requests[0]!.id}/archive`)).status()).toBe(204);
});
