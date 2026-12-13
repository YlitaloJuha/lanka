// Shared by the break-glass specs: a canvas with a flowchart, and a canvas inside one of its shapes.

import type { APIRequestContext, Page } from '@playwright/test';
import { expect } from './test.ts';
import { newCanvas } from './people.ts';

export const FLOW = 'Spec\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n';
export const fence = (code: string) => `Spec\n\n\`\`\`mermaid\n${code}\n\`\`\`\n`;
/** What a note page shows after a render crash (TextNode's ErrorBoundary). */
export const CRASH = "This page couldn't be shown";

export async function tokenOf(page: Page) {
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: `E2E glass ${Math.random()}` }) });
    return ((await res.json()) as { token: string }).token;
  });
  return { authorization: `Bearer ${token}` };
}

export const idOf = (page: Page) => /\/c\/([^/?#]+)/.exec(page.url())![1]!;

export const json = <T,>(page: Page, url: string, method: string, body?: unknown) =>
  page.evaluate(
    async ([u, m, b]) => {
      const res = await fetch(u as string, { method: m as string, ...(b === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }) });
      const text = await res.text();
      return { status: res.status, body: (text ? JSON.parse(text) : undefined) as unknown };
    },
    [url, method, body],
  ) as Promise<{ status: number; body: T }>;

/** A new canvas with one note holding `text`, open in the page. */
export async function canvasWith(page: Page, request: APIRequestContext, title: string, text = FLOW, project?: string) {
  await page.goto('/');
  const auth = await tokenOf(page);
  await newCanvas(page, title, project);
  const id = idOf(page);
  const made = await request.post(`/api/v1/canvases/${id}/notes`, { headers: auth, data: { text, x: 40, y: 160 } });
  const note = ((await made.json()) as { id: string }).id;
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
  return { id, note, auth };
}

export const shape = (page: Page, name: string) => page.locator('.mermaid g.node', { hasText: name }).first();

export async function addInside(page: Page, name = 'Pay') {
  await shape(page, name).click();
  await page.getByRole('button', { name: 'Add a canvas inside' }).click();
  await expect(page.locator('.lk-lens')).toHaveAttribute('data-state', 'open');
  await page.keyboard.press('Escape');
  await expect(page.locator('.dg-pop')).toHaveCount(0);
}

export const settled = async (page: Page) => {
  await expect(page.locator('.lk-lens-ghost')).toHaveCount(0);
  await expect(page.locator('.lk-lens-rim')).toHaveCount(0);
  await expect(page.locator('.shell-page')).not.toHaveClass(/is-lens-moving/);
  await expect(page.locator('.shell-page > main')).toHaveCSS('opacity', '1');
};

/** Into the shape's canvas, by a click; the inner canvas's id. */
export async function goIn(page: Page) {
  const from = idOf(page);
  await page.locator('.lk-lens-host').first().click();
  await expect(page).not.toHaveURL(new RegExp(from));
  await settled(page);
  return idOf(page);
}
