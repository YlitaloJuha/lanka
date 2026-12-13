// Edits made offline: a window that lost its connection to the engine catches up, and the other window sees them.

import { expect, test, type Page, type WebSocketRoute } from './test.ts';
import { addNote, newCanvas, pageAs } from './people.ts';

/** Ann's new canvas, open in two windows with one note. */
async function twoWindows(ann: Page, other: Page, title: string, note: string) {
  await ann.goto('/');
  await newCanvas(ann, title);
  await addNote(ann, note);
  await other.goto(new URL(ann.url()).pathname);
  await expect(other.getByRole('group', { name: `Note: ${note}` })).toBeVisible();
}

test('edits made offline sync when the connection is back', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  const other = await pageAs(browser, 'ann');
  // The canvas socket runs through here, so the test can cut it (browser offline mode keeps open sockets)
  let online = true;
  const sockets: WebSocketRoute[] = [];
  await ann.routeWebSocket(/\/collab/, (ws) => {
    if (!online) return void ws.close();
    ws.connectToServer();
    sockets.push(ws);
  });
  await twoWindows(ann, other, 'E2E Offline', 'Online note');

  online = false;
  await ann.context().setOffline(true);
  await Promise.all(sockets.map((ws) => ws.close()));
  await expect(ann.getByText('Offline · changes sync later')).toBeVisible();
  await addNote(ann, 'Written on the train');
  await expect(ann.getByRole('group', { name: 'Note: Written on the train' })).toBeVisible();

  online = true;
  await ann.context().setOffline(false);
  await expect(ann.getByText('Offline · changes sync later')).toHaveCount(0, { timeout: 20_000 });
  await expect(other.getByRole('group', { name: 'Note: Written on the train' })).toBeVisible();
});
