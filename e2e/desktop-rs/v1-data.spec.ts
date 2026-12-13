// The move from v1 in the Tauri app: a v1 desktop folder (e2e/support/v1-desktop) opens with its person,
// projects, canvases and notes, after one backup, and without what only v1 used.

import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { copyV1Desktop, V1_USER } from '../support/v1-desktop.ts';
import { ownPage, quit, startApp } from './app.ts';

test('a v1 data folder opens with its person, projects and notes', async () => {
  const data = mkdtempSync(path.join(os.tmpdir(), 'lanka-v1-'));
  await copyV1Desktop(data);
  const run = await startApp(data);
  const page = await ownPage(run);

  await page.signedIn(V1_USER.name);
  expect(await page.eval((d) => !!d.byPlaceholder('Your name'))).toBe(false);
  const inSidebar = (name: string) => page.eval((d, n) => d.visible(d.byText(n, d.byRole('navigation', 'Sidebar')!)), name);
  expect(await inSidebar('Garden')).toBe(true);
  expect(await inSidebar('Roadmap')).toBe(true);
  await page.eval((d) => d.click(d.byText('Roadmap', d.byRole('navigation', 'Sidebar')!)!));
  await page.until((d) => d.visible(d.byText('Ship the garden planner by spring.')));

  expect(readdirSync(path.join(data, 'data', 'backups')).filter((n) => n.startsWith('update-'))).toHaveLength(1);
  for (const gone of ['releases', 'caddy', 'desktop.json', 'data/desktop-solo.json', 'data/lanka.sqlite']) expect(existsSync(path.join(data, gone)), gone).toBe(false);
  await quit(run);
});
