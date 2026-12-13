// The admin page lanka-host embeds is the one the source builds, small, and loads only itself.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUDGET, OUT, buildPage, type PageFile } from './build.ts';

describe('The host admin page', () => {
  it('is fresh (run `node apps/host-admin/build.ts`), within budget and loads only its own files', async () => {
    const built = await buildPage();
    let size = 0;
    for (const name of Object.keys(built) as PageFile[]) {
      expect(readFileSync(path.join(OUT, name), 'utf8'), `${name} is stale`).toBe(built[name]);
      size += built[name].length;
    }
    expect(size).toBeLessThan(BUDGET);
    const html = built['index.html'];
    expect([...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]!.slice(0, 20))).toEqual(['data:image/svg+xml,%', '/admin.css', '/admin.js']);
    expect(built['admin.css']).not.toMatch(/@import|url\(\s*["']?(?!data:)/);
  }, 30_000);
});
