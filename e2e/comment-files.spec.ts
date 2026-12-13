// Pictures and PDFs on note comments: attached to a new thread and to a reply, seen by the other person, PDFs as file chips (open or download).

import { expect, test } from './test.ts';
import { tinyPdf } from './support/fake-pdf.ts';
import { addNote, pageAs, panelTab, sharedCanvas } from './people.ts';

const NOTE = 'Gateway retries';
/** A blue PNG, 160 × 90. */
const SKETCH = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAKAAAABaCAIAAACwpMoFAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAo0lEQVR42u3RQQ0AAAjEsJOCJPy/kIIPaDIFa6pHh4sFgAVYgAVYgAVYgAELsAALsAALsAADFmABFmABFmABFmDAAizAAizAAizAgAVYgAVYgAVYgAELsAALsAALsAALMGABFmABFmABFmDAAizAAizAAizAgF0ALMACLMACLMACDFiABViABViABRiwAAuwAAuwAAuwAAMWYAEWYAEWYAH+1QIRfNhIXIxa7AAAAABJRU5ErkJggg==',
  'base64',
);

test('comments carry pictures and PDFs; both people see and read them', async ({ browser }) => {
  test.setTimeout(60_000);
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  await ann.goto('/');
  await bea.goto('/');
  const canvasId = await sharedCanvas(ann, bea, `E2E Comment files ${Date.now()}`);
  await ann.goto(`/c/${canvasId}`);
  await addNote(ann, NOTE);

  // Ann attaches a two-page PDF and a picture to a new thread on the note
  await ann.getByRole('group', { name: `Note: ${NOTE}` }).locator('.lk-node-title').click();
  await panelTab(ann, 'Comments');
  const annComments = ann.getByRole('region', { name: 'Comments' });
  await annComments.getByLabel('Attach pictures or PDFs').setInputFiles([
    { name: 'review.pdf', mimeType: 'application/pdf', buffer: tinyPdf([['API review', 'Five retries'], ['Open questions', 'Who owns the gateway?']]) },
    { name: 'sketch.png', mimeType: 'image/png', buffer: SKETCH },
  ]);
  const chips = annComments.getByRole('list', { name: 'Files to send' });
  await expect(chips).toContainText('review.pdf · 2 pages');
  await expect(chips).toContainText('160 × 90');
  // A file of another kind is refused before it uploads
  await annComments.getByLabel('Attach pictures or PDFs').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('plain') });
  await expect(annComments.getByRole('alert')).toContainText('notes.txt: attach PNG, JPEG, WebP, GIF or PDF');
  const box = annComments.getByPlaceholder('Write a comment… @ to mention');
  await box.fill('The review and a sketch');
  await box.press('Enter');
  const annThread = annComments.locator('.cm-thread').filter({ hasText: 'The review and a sketch' });
  await expect(annThread.getByRole('link', { name: 'Open PDF review.pdf' })).toBeVisible();
  await expect(annThread.getByRole('button', { name: /^Open picture 1 of 1/ })).toBeVisible();
  await expect(chips).toHaveCount(0);

  // Bea, on her own engine, sees the PDF as a file chip
  await bea.goto(`/c/${canvasId}`);
  await bea.getByRole('group', { name: `Note: ${NOTE}` }).locator('.lk-node-title').click();
  await panelTab(bea, 'Comments');
  const beaComments = bea.getByRole('region', { name: 'Comments' });
  const beaThread = beaComments.locator('.cm-thread').filter({ hasText: 'The review and a sketch' });
  await expect(beaThread.getByRole('link', { name: 'Open PDF review.pdf' })).toBeVisible({ timeout: 15_000 });
  await expect(beaThread.getByRole('link', { name: 'Open PDF review.pdf' })).toHaveAttribute('href', /comment-files/);

  // She replies with a PDF alone
  await beaThread.getByRole('button', { name: 'Reply' }).click();
  await beaThread.getByLabel('Attach pictures or PDFs').setInputFiles({ name: 'counter.pdf', mimeType: 'application/pdf', buffer: tinyPdf([['Three retries are enough']]) });
  await expect(beaThread.getByRole('list', { name: 'Files to send' })).toContainText('counter.pdf · 1 page');
  await beaThread.getByRole('button', { name: 'Reply', exact: true }).last().click();
  await expect(annThread.getByRole('link', { name: 'Open PDF counter.pdf' })).toBeVisible({ timeout: 15_000 });
  await expect(beaThread.getByRole('button', { name: /^Open picture 1 of 1/ })).toBeVisible();
});
