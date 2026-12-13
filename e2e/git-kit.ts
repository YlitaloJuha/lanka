// Git specs side by side: each test gets a project of its own and a copy of ann/demo of its own on the fake GitHub
// (`ann/demo-<name>`, e2e/support/fake-github.ts), so one test's link, reset or merged pull request
// never reaches another's.

import { randomBytes } from 'node:crypto';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { FAKE_GITHUB } from './people.ts';

export interface OwnRepo {
  /** The project's id and name. */
  project: string;
  name: string;
  /** `ann/demo-…`, and its page on GitHub. */
  repo: string;
  html: string;
  /** A switch on this repo's state: `fake('pull', { number: 12, state: 'merged' })`, `fake('file', { path, push: 1 }, text)`. */
  fake(cmd: string, query?: Record<string, string | number>, body?: string): Promise<void>;
  /** Links the project to the repo (the token's name from the fake: github_pat_full, github_pat_activity, …). */
  link(token?: string): Promise<void>;
  unlink(): Promise<void>;
}

/** The link dialog's host: GitHub used before when it's offered (the picker waits for the list), else the kind and its prefilled address. */
export async function pickGithub(dialog: Locator) {
  const used = dialog.getByLabel('Host', { exact: true });
  const kind = dialog.getByRole('radio', { name: 'GitHub' });
  await expect(used.or(kind)).toBeVisible();
  if (await used.count()) {
    const label = await used.locator('option', { hasText: /^GitHub · github\.com$/ }).first().textContent({ timeout: 1000 }).catch(() => null);
    if (label) return used.selectOption({ label });
    await used.selectOption({ label: 'Another host…' });
  }
  await kind.check();
  await expect(dialog.getByLabel('Web address')).toHaveValue('https://github.com');
}

/** A new project named `<label> <id>`, and a repo copy for it, not linked yet. */
export async function ownRepo(page: Page, request: APIRequestContext, label: string): Promise<OwnRepo> {
  if (page.url() === 'about:blank') await page.goto('/');
  const tag = randomBytes(3).toString('hex');
  const headers = { origin: new URL(page.url()).origin };
  const made = await page.request.post('/api/projects', { data: { name: `${label} ${tag}` }, headers });
  expect(made.status(), await made.text()).toBe(201);
  const { id: project, name } = (await made.json()) as { id: string; name: string };
  const repo = `ann/demo-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${tag}`;
  return {
    project,
    name,
    repo,
    html: `https://github.com/${repo}`,
    fake: async (cmd, query = {}, body) => {
      const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)])), repo });
      expect((await request.post(`${FAKE_GITHUB}/__fake/${cmd}?${q}`, body === undefined ? {} : { data: body })).ok()).toBe(true);
    },
    link: async (token = 'github_pat_full') => {
      const res = await page.request.put(`/api/projects/${project}/repo`, { data: { kind: 'github', webBase: 'https://github.com', repo, token }, headers });
      expect(res.status(), await res.text()).toBe(200);
    },
    unlink: async () => {
      await page.request.delete(`/api/projects/${project}/repo`, { headers });
    },
  };
}
