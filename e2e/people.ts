// The test people, their saved browser state (setup.ts) and helpers for specs.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { ENGINE_BIN } from './binaries.ts';
import { ENGINE_KEY, ENGINE_URL, HOST_URL, HOST_VIA, LINE_SWITCH, PORT, PORTS, type Who } from './ports.ts';

export { ANN, BEA } from './accounts.ts';
export type { Who } from './ports.ts';

export const FAKE_GITHUB = `http://127.0.0.1:${PORTS.github}`;
export const FAKE_GITLAB = `http://127.0.0.1:${PORTS.gitlab}`;

/** Saved state, per E2E_PORT so runs on other ports can go side by side. */
export const AUTH_DIR = `e2e/.auth/${PORT}`;

/** A person's saved browser state on their engine (its local storage: the quiet start setup.ts leaves). */
export const stateOf = (who: Who) => `${AUTH_DIR}/${who}.json`;

/** Where a person's pages go: their own engine. */
export const urlOf = (who: Who) => ENGINE_URL[who];

/** A person's session on the host (setup.ts signs them in there, as their engine will once it syncs): the bearer token. */
export const hostTokenOf = (who: Who): string => (JSON.parse(readFileSync(`${AUTH_DIR}/host.json`, 'utf8')) as Record<Who, string>)[who];

/** A recovery link and password for Ann's or Bea's account, from the harness (e2e/server.ts), as the host's admin gives one. */
export async function recoveryLink(who: Who): Promise<{ token: string; password: string }> {
  return (await (await fetch(`${LINE_SWITCH}/link/${who}`)).json()) as { token: string; password: string };
}

/** Calls the host's HTTP API as a person's engine does. */
export function hostAs(request: APIRequestContext, who: Who) {
  const headers = { authorization: `Bearer ${hostTokenOf(who)}` };
  return {
    get: (route: string) => request.get(HOST_URL + route, { headers }),
    post: (route: string, data?: unknown) => request.post(HOST_URL + route, { headers, data }),
    patch: (route: string, data?: unknown) => request.patch(HOST_URL + route, { headers, data }),
    delete: (route: string) => request.delete(HOST_URL + route, { headers }),
  };
}

/**
 * A project of the test's own, hosted, with Bea as an editor: made on Ann's engine, published to the host, and joined on
 * Bea's through an invite link (Bea's engine reaches the host through its line); Bea's fills from the host.
 */
export async function hostedProject(ann: Page, bea: Page, name: string): Promise<string> {
  const made = await ann.request.post('/api/projects', { data: { name } });
  expect(made.status()).toBe(201);
  const { id } = (await made.json()) as { id: string };
  expect((await ann.request.post(`/api/projects/${id}/publish`, { data: { host: HOST_VIA.ann } })).status()).toBe(200);
  const invite = await ann.request.post(`/api/projects/${id}/host/invites`, { data: { role: 'editor' } });
  expect(invite.status()).toBe(201);
  const { token, password } = (await invite.json()) as { token: string; password: string };
  expect((await bea.request.post('/api/join', { data: { host: HOST_VIA.bea, token, password } })).status()).toBe(200);
  return id;
}

/** A project of the test's own, published to the host with Ann alone: assignees show only in a shared project. */
export async function publishedProject(ann: Page, name: string): Promise<string> {
  const made = await ann.request.post('/api/projects', { data: { name } });
  expect(made.status()).toBe(201);
  const { id } = (await made.json()) as { id: string };
  expect((await ann.request.post(`/api/projects/${id}/publish`, { data: { host: HOST_VIA.ann } })).status()).toBe(200);
  return id;
}

/** A new canvas of Ann's in a hosted project of its own (`<title> project`, Bea an editor), there on Bea's engine too. */
export async function sharedCanvas(ann: Page, bea: Page, title: string): Promise<string> {
  const projectId = await hostedProject(ann, bea, `${title} project`);
  const made = await ann.request.post('/api/canvases', { data: { title, projectId } });
  expect(made.status()).toBe(201);
  const { id } = (await made.json()) as { id: string };
  await arrived(bea, id);
  return id;
}

/** Waits until a canvas is in a person's library (one made elsewhere arrives through the host). */
export async function arrived(page: Page, canvasId: string) {
  await expect
    .poll(async () => ((await (await page.request.get('/api/canvases')).json()) as { canvases: { id: string }[] }).canvases.some((c) => c.id === canvasId), { timeout: 15_000 })
    .toBe(true);
}

/** Bea's engine's line to the host: cut takes her engine offline, mend brings it back. */
export const line = {
  cut: async () => void (await fetch(`${LINE_SWITCH}/cut`)),
  mend: async () => void (await fetch(`${LINE_SWITCH}/mend`)),
};

/** A whole new text for a note, as an agent sends it: with the version it just read. */
export async function rewriteNote(request: APIRequestContext, headers: Record<string, string>, canvasId: string, noteId: string, text: string) {
  const read = (await (await request.get(`/api/v1/canvases/${canvasId}`, { headers })).json()) as { notes: { id: string; version: string }[] };
  return request.patch(`/api/v1/canvases/${canvasId}/notes/${noteId}`, { headers, data: { text, baseVersion: read.notes.find((n) => n.id === noteId)!.version } });
}

/** A new agent (an API token) for this test alone, made from a signed-in page, and the one this browser's Ask and new chats
 *  pick (otherwise the newest of everyone's: another test's, side by side). */
export async function ownAgent(page: Page, name: string): Promise<{ auth: Record<string, string>; token: string; id: string }> {
  const made = await page.evaluate(async (name) => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    const { token, info } = (await res.json()) as { token: string; info: { id: string } };
    localStorage.setItem('lanka.askAgent', info.id);
    return { token, id: info.id };
  }, name);
  return { ...made, auth: { authorization: `Bearer ${made.token}` } };
}

/** A page for one person, in a context of its own, on their engine. */
export async function pageAs(browser: Browser, who: Who): Promise<Page> {
  const context = await browser.newContext({ storageState: stateOf(who), baseURL: urlOf(who) });
  return context.newPage();
}

/** Creates a canvas in a project (Personal unless said) from the sidebar and opens it. */
export async function newCanvas(page: Page, title: string, project = 'Personal') {
  await page.getByRole('button', { name: `New canvas in ${project}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New canvas' });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByRole('button', { name: 'Create canvas' }).click();
  // Wait for this canvas: another one may be open already, with the same kind of URL
  await expect(page.getByRole('banner').getByRole('textbox')).toHaveValue(title);
  await expect(page.locator('.react-flow')).toBeVisible();
}

/** Adds a note from the toolbar, types it and stops editing. */
export async function addNote(page: Page, text: string) {
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const editor = page.locator('.cm-content[contenteditable="true"]');
  await expect(editor).toBeFocused();
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
}


export type PanelTab = 'Details' | 'Tasks' | 'Comments' | 'History' | 'Changes';

/** The right panel at a tab (its button, then the tab). The canvas's own tabs (Tasks, Changes) show while no
 *  note is the panel's subject, so those go back to the canvas first. Returns the tab's region. */
export async function panelTab(page: Page, tab: PanelTab) {
  const aside = page.getByRole('complementary', { name: 'Panel' });
  if (!(await aside.isVisible())) await page.getByRole('button', { name: 'Panel', exact: true }).click();
  await expect(aside).toBeVisible();
  if (tab === 'Tasks' || tab === 'Changes') {
    const back = aside.getByRole('button', { name: 'Back to the canvas' });
    if (await back.isVisible()) await back.click();
  }
  await aside.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
  const region = page.getByRole('region', { name: tab, exact: true });
  await expect(region).toBeVisible();
  return region;
}

/** The canvas's recently deleted notes and files: Changes, then its ⋯ menu. Returns their region. */
export async function recentlyDeleted(page: Page) {
  const changes = await panelTab(page, 'Changes');
  const bin = page.getByRole('region', { name: 'Recently deleted', exact: true });
  if (await bin.isVisible()) return bin;
  await changes.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Recently deleted' }).click();
  await expect(bin).toBeVisible();
  return bin;
}

/** The floating Assistant, opened from the sidebar on any page. */
export async function openAgents(page: Page) {
  const region = page.getByRole('region', { name: 'Assistant', exact: true });
  if (!(await region.isVisible())) await page.getByRole('navigation', { name: 'Sidebar' }).getByRole('button', { name: /^Assistant/ }).click();
  await expect(region).toBeVisible();
  return region;
}

/** The panel wide enough for Agents' list beside an open chat (it shows one or the other when narrower), from the
 *  page's next load on. */
export async function widePanel(page: Page) {
  await page.addInitScript(() => {
    const f = JSON.parse(localStorage.getItem('lanka.frame') ?? 'null') as { panel?: boolean; tab?: string; size?: { panel?: number } } | null;
    if ((f?.size?.panel ?? 0) >= 640) return;
    localStorage.setItem('lanka.frame', JSON.stringify({ panel: f?.panel ?? false, tab: f?.tab ?? 'tasks', size: { sidebar: 248, list: 280, ...f?.size, panel: 640 } }));
  });
}

/** A click on the canvas where no note is: a click in a note's words edits it. Waits for a free spot (a dialog may
 *  still be closing over the canvas). */
export async function clickCanvas(page: Page) {
  const pane = page.locator('.react-flow__pane');
  let spot: { x: number; y: number } | undefined;
  await expect
    .poll(async () => {
      const box = await pane.boundingBox();
      if (!box) return false;
      for (const [fx, fy] of [[0.97, 0.5], [0.5, 0.95], [0.03, 0.5], [0.97, 0.2], [0.5, 0.2]] as const) {
        const x = box.x + box.width * fx;
        const y = box.y + box.height * fy;
        const free = await page.evaluate(([x, y]) => {
          const el = document.elementFromPoint(x, y);
          return !!el?.closest('.react-flow__pane') && !el.closest('.react-flow__node');
        }, [x, y] as const);
        if (free) {
          spot = { x, y };
          return true;
        }
      }
      return false;
    }, { message: 'a free spot on the canvas' })
    .toBe(true);
  await page.mouse.click(spot!.x, spot!.y);
}

/** A new engine on temp data of its own, for a person's very first visit (the New canvas prompt, the tour): its address
 *  (the engines' key cookie covers it: cookies don't tell ports apart) and a stop that removes it. */
export async function freshEngine(): Promise<{ url: string; stop(): Promise<void> }> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lanka-e2e-fresh-'));
  const port = await new Promise<number>((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('LANKA_')));
  const web = process.env.E2E_WEB_DIST ? { LANKA_WEB_DIST: path.resolve(process.env.E2E_WEB_DIST) } : {};
  const providers = { CLAUDE_CONFIG_DIR: path.join(dir, 'claude-home'), CODEX_HOME: path.join(dir, 'codex-home') };
  const child = spawn(ENGINE_BIN, [], {
    env: {
      ...own, ...web, ...providers, HOME: dir, USERPROFILE: dir,
      LANKA_DB: path.join(dir, 'journal.sqlite'), LANKA_LIBRARY: path.join(dir, 'library'), LANKA_DATA_DIR: dir, LANKA_GITHUB_API: FAKE_GITHUB,
      LANKA_PORT: String(port), LANKA_HOST_BIND: '127.0.0.1', LANKA_ENGINE_KEY: ENGINE_KEY,
    },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  await new Promise<void>((resolve, reject) => {
    child.on('message', (m: { t?: string; text?: string }) => (m.t === 'ready' ? resolve() : m.t === 'error' ? reject(new Error(m.text)) : undefined));
    child.once('exit', (code) => reject(new Error(`the fresh engine stopped (${code})`)));
  });
  return {
    url: `http://127.0.0.1:${port}`,
    stop: async () => {
      const gone = new Promise((r) => child.once('exit', r));
      child.send({ t: 'stop' });
      await Promise.race([gone, new Promise((r) => setTimeout(r, 5000))]);
      child.kill('SIGKILL');
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** On computers without either CLI, skip the optional setup and continue to New canvas. */
export async function skipAgentSetup(page: Page) {
  const skip = page.getByRole('button', { name: 'Start without an agent' });
  await skip.or(page.getByRole('dialog', { name: 'New canvas' })).waitFor();
  if (await skip.isVisible()) await skip.click();
}

/** A person's first start on an engine: their name; the New canvas prompt follows. */
export async function firstStart(page: Page, name: string, url = '/') {
  await page.goto(url);
  await page.getByLabel('What should Lanka call you?').fill(name);
  await page.getByRole('button', { name: 'Trackpad', exact: true }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await skipAgentSetup(page);
}

/** The Assistant list's New chat button (its top; the empty pane may offer another of the same name). */
export function newChat(page: Page) {
  return page.getByRole('navigation', { name: 'Chats and asks' }).getByRole('button', { name: 'New chat', exact: true });
}

/** A chat's row in the Assistant list, by its title and its agent (other specs' chats share the list). */
export function chatRow(page: Page, title: string | RegExp, agent: string) {
  return page.getByRole('navigation', { name: 'Chats and asks' }).locator('.msg-row').filter({ hasText: title }).filter({ hasText: agent });
}
