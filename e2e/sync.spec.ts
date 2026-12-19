// Hosted projects between two engines (issue #25 Y2, Y3): Ann and Bea each on their own engine, one host between them.
// What one writes shows on the other; Bea's engine goes offline and comes back, and both end up with everything, pictures too.

import { randomBytes } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { expect, test, type Page } from './test.ts';
import { addNote, ANN, arrived, hostedProject, line, newCanvas, pageAs } from './people.ts';
import { PORTS } from './ports.ts';

/** Ann's new canvas in a new hosted project, open on both engines with one note. The project's name, with a tag of its own so a retry or a repeat finds one of it. */
async function together(ann: Page, bea: Page, name: string, title: string, note: string): Promise<string> {
  const project = `${name} ${randomBytes(2).toString('hex')}`;
  await ann.goto('/');
  await bea.goto('/');
  const projectId = await hostedProject(ann, bea, project);
  await ann.goto('/p/' + projectId + '/features');
  await newCanvas(ann, title, project);
  await addNote(ann, note);
  const path = new URL(ann.url()).pathname;
  await arrived(bea, path.split('/').pop()!);
  await bea.goto(path);
  // Through the host: a slow runner, or a line just mended after the test before, takes longer than a laptop
  await expect(bea.getByRole('group', { name: `Note: ${note}` })).toBeVisible({ timeout: 30_000 });
  return project;
}

test.afterEach(() => line.mend());

/** A solid 48 × 32 RGB PNG. */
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
  head.writeUInt32BE(48, 0);
  head.writeUInt32BE(32, 4);
  head[8] = 8;
  head[9] = 2;
  const row = Buffer.from([0, ...Array.from({ length: 48 }, () => [r, g, b]).flat()]);
  const pixels = Buffer.concat(Array.from({ length: 32 }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

/** The browser's DataTransfer and ClipboardEvent, which the e2e types (Node only) don't know. */
type PasteGlobals = { DataTransfer: new () => { items: { add(file: File): void } }; ClipboardEvent: new (type: string, init: object) => Event };

/** Pastes a picture onto the open canvas, as ⌘V does. */
async function pastePicture(page: Page, name: string, bytes: Buffer) {
  await page.locator('.react-flow__pane').evaluate(
    (el, [file, b64]) => {
      const web = globalThis as unknown as PasteGlobals;
      const data = new web.DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(b64!), (c) => c.charCodeAt(0))], file!, { type: 'image/png' }));
      el.dispatchEvent(new web.ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    },
    [name, bytes.toString('base64')],
  );
}

/** The picture in a file node has loaded (its bytes reached this engine). */
const pictureShown = (page: Page, name: string) =>
  expect
    .poll(() => page.getByRole('group', { name: `File: ${name}` }).locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth).catch(() => 0), { timeout: 30_000 })
    .toBeGreaterThan(0);

test("Ann's canvas opens on Bea's engine; edits and presence go both ways", async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  const project = await together(ann, bea, 'E2E Hosted', 'E2E Shared board', 'From Ann');

  await addNote(bea, 'From Bea');
  await expect(ann.getByRole('group', { name: 'Note: From Bea' })).toBeVisible();
  await expect(bea.locator(`.people .avatar[aria-label="${ANN.name}"]`)).toBeVisible();
  // Bea's sidebar has the project, joined from the host
  await expect(bea.getByRole('button', { name: `New canvas in ${project}`, exact: true })).toBeVisible();
});

test("Bea's engine offline: her edits wait, the page says so, and both engines converge when it's back", async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  await together(ann, bea, 'E2E Offline project', 'E2E Train', 'Before');

  await line.cut();
  const chip = bea.getByRole('status').filter({ hasText: `127.0.0.1:${PORTS.line} offline · changes sync later` });
  await expect(chip).toBeVisible({ timeout: 15_000 });
  await addNote(bea, 'On the train');
  await addNote(ann, 'At the office');
  await expect(ann.getByRole('group', { name: 'Note: At the office' })).toBeVisible();
  await expect(bea.getByRole('group', { name: 'Note: At the office' })).toHaveCount(0);

  await line.mend();
  await expect(chip).toHaveCount(0, { timeout: 30_000 });
  for (const page of [ann, bea]) for (const note of ['Before', 'On the train', 'At the office']) await expect(page.getByRole('group', { name: `Note: ${note}` })).toBeVisible({ timeout: 30_000 });
});

test('a picture Bea adds offline goes up once her engine is back, and shows on Ann\'s', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  await together(ann, bea, 'E2E Pictures project', 'E2E Moodboard', 'Ideas');

  await line.cut();
  await expect(bea.getByRole('status').filter({ hasText: 'offline · changes sync later' })).toBeVisible({ timeout: 15_000 });
  await pastePicture(bea, 'sunset.png', png(240, 120, 40));
  await pictureShown(bea, 'sunset.png');
  await expect(ann.getByRole('group', { name: 'File: sunset.png' })).toHaveCount(0);

  await line.mend();
  await expect(ann.getByRole('group', { name: 'File: sunset.png' })).toBeVisible({ timeout: 30_000 });
  await pictureShown(ann, 'sunset.png');
});
