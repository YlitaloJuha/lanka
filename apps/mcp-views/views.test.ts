// The views the engine embeds are the ones the source builds, small, and load nothing.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUDGET, OUT, VIEWS, buildViews, diagramCss } from './build.ts';

describe('MCP App views', () => {
  it('are fresh (run `node apps/mcp-views/build.ts`), within budget and self-contained', async () => {
    const built = await buildViews();
    for (const name of Object.keys(VIEWS) as (keyof typeof VIEWS)[]) {
      const html = built[name];
      expect(readFileSync(path.join(OUT, `${name}.html`), 'utf8'), `${name}.html is stale`).toBe(html);
      expect(html.length).toBeLessThan(BUDGET);
      expect(html.startsWith('<!doctype html>')).toBe(true);
      expect(html).not.toMatch(/(src|href|action)\s*=\s*["']?\s*(https?:)?\/\/|@import|url\(\s*["']?(https?:)?\/\/|fetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/);
      expect(html.match(/<script/g)).toHaveLength(1);
    }
  }, 30_000);

  it('take the diagram rules from the web app', () => {
    const css = diagramCss();
    expect(css).toContain('.lk-flow-label');
    expect(css).toContain('lk-seq');
    expect(css).not.toMatch(/url\(/);
  });
});
