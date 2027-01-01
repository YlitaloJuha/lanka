// Helpers for the break-panel specs: canvases held by shapes through the API, the Projects tree.

import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { apiCanvas, apiNote, type Auth } from './web-kit.ts';

export const FLOW = 'Spec\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n';

export const treeOf = (page: Page) => page.getByRole('navigation', { name: 'Canvases' });

export type Holder = { id: string; note: string };

export async function flowCanvas(request: APIRequestContext, auth: Auth, title: string, projectId?: string): Promise<Holder> {
  const id = await apiCanvas(request, auth, title, 'project', projectId);
  const note = await apiNote(request, auth, id, FLOW, { x: 40, y: 160, w: 520 });
  return { id, note };
}

/** `holder`'s shape holds `inner`. */
export async function hold(request: APIRequestContext, auth: Auth, holder: Holder, inner: string, shape = 'a') {
  const res = await request.patch(`/api/v1/canvases/${holder.id}/notes/${holder.note}/shapes/${shape}`, { headers: auth, data: { canvas: inner } });
  expect(res.status(), await res.text()).toBe(200);
}

export async function letGo(request: APIRequestContext, auth: Auth, holder: Holder, shape = 'a') {
  const res = await request.patch(`/api/v1/canvases/${holder.id}/notes/${holder.note}/shapes/${shape}`, { headers: auth, data: { canvas: null } });
  expect(res.status(), await res.text()).toBe(200);
}

export const insideOf = (page: Page, title: string) => treeOf(page).getByRole('group', { name: `Inside ${title}`, exact: true });

/** A canvas's row in the tree. */
export const rowOf = (page: Page, title: string) => treeOf(page).locator('.row', { has: page.locator('.row-title', { hasText: title }) }).first();

/** `done` of `total` tracked notes on a canvas. */
export async function fillItems(request: APIRequestContext, auth: Auth, canvasId: string, done: number, total: number) {
  for (let i = 0; i < total; i++) {
    const made = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: `Item ${i}`, x: 0, y: 200 * i } });
    const id = ((await made.json()) as { id: string }).id;
    await request.patch(`/api/v1/canvases/${canvasId}/notes/${id}`, { headers: auth, data: { state: i < done ? 'done' : 'planned' } });
  }
}

/** Every save and its list refresh have gone by. */
export const quiet = (page: Page) => page.waitForTimeout(3000);

/** How many times `count` was 0 over `ms`, looking every 100 ms. */
export async function goneCount(page: Page, count: () => Promise<number>, ms: number) {
  let gone = 0;
  for (let t = 0; t < ms; t += 100) {
    if ((await count()) === 0) gone++;
    await page.waitForTimeout(100);
  }
  return gone;
}

export async function postAs(page: Page, url: string, body: unknown) {
  return (await page.evaluate(
    async ({ url, body }) => {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    { url, body },
  )) as { status: number; body: { id?: string; user?: { id?: string } } };
}
