// The landing page (scripts/site.ts) loads only its own files, links out only to the repository's files that exist, and keeps its
// headings and pictures accessible.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FEATURES, REPO_URL, SMALL, buildSite } from './site.ts';

const REPO = path.resolve(import.meta.dirname, '..');
const PAGES = 'https://ylitalojuha.github.io/lanka/';

/** The anchors GitHub gives a Markdown file's headings (outside code blocks). */
function headingSlugs(markdown: string): string[] {
  return markdown.replace(/^```[\s\S]*?^```/gm, '').split('\n').filter((l) => /^#{1,6} /.test(l))
    .map((l) => l.replace(/^#+ /, '').trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-'));
}

describe('the landing page', () => {
  let out = '';
  let html = '';
  let css = '';
  const attrs = (tag: string, name: string, page = html) => [...page.matchAll(new RegExp(`<${tag}\\b[^>]*\\s${name}="([^"]*)"`, 'g'))].map((m) => m[1]!);

  beforeAll(async () => {
    out = mkdtempSync(path.join(os.tmpdir(), 'lanka-site-'));
    await buildSite(out);
    html = readFileSync(path.join(out, 'index.html'), 'utf8');
    css = readFileSync(path.join(out, 'site.css'), 'utf8');
  }, 60_000);

  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it.each(['source', 'built'])('loads every local asset on the %s page', (version) => {
    const dir = version === 'source' ? path.join(REPO, 'site') : out;
    const page = readFileSync(path.join(dir, 'index.html'), 'utf8');
    const styles = readFileSync(path.join(dir, 'site.css'), 'utf8');
    const srcset = [...attrs('img', 'srcset', page), ...attrs('source', 'srcset', page)].flatMap((s) => s.split(',').map((c) => c.trim().split(/\s+/)[0]!));
    const links = [...page.matchAll(/<link\b([^>]*)>/g)].filter((m) => !/rel="canonical"/.test(m[1]!)).map((m) => m[1]!.match(/href="([^"]*)"/)![1]!);
    const urls = [...styles.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]!.replace(/^["']|["']$/g, '')).filter((u) => !u.startsWith('data:'));
    const loaded = [...attrs('img', 'src', page), ...srcset, ...links, ...urls];
    expect(loaded.length).toBeGreaterThan(20);
    for (const file of loaded) {
      expect(file, file).not.toMatch(/^([a-z]+:|\/)/);
      if (version === 'built') expect(file).not.toContain('..');
      else expect(file).not.toMatch(/^dist\//);
      expect(existsSync(path.join(dir, file)), file).toBe(true);
    }
  });

  it('runs no scripts and forbids anything from elsewhere', () => {
    expect(html).not.toMatch(/<script|<iframe|\son[a-z]+=|\sstyle="/i);
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none';`);
    expect(css).not.toMatch(/@import|https?:\/\/(?!www\.w3\.org\/2000\/svg)/);
  });

  it('links out only to the repository, and to its files and headings that exist', () => {
    const away = attrs('a', 'href').filter((h) => !h.startsWith('#') && h !== './');
    expect(away.length).toBeGreaterThan(10);
    for (const href of away) {
      expect(href === REPO_URL || href.startsWith(`${REPO_URL}/`), href).toBe(true);
      const [, file, anchor] = href.match(/\/blob\/main\/([^#]+)(?:#(.+))?/) ?? [];
      if (!file) continue;
      expect(existsSync(path.join(REPO, file)), file).toBe(true);
      if (anchor) expect(headingSlugs(readFileSync(path.join(REPO, file), 'utf8')), href).toContain(anchor);
    }
    for (const meta of [...html.matchAll(/content="(https:[^"]*)"/g)].map((m) => m[1]!)) expect(meta.startsWith(PAGES), meta).toBe(true);
  });

  it('offers the Mac, Windows x64 and Windows ARM64 downloads in both sections and the README', () => {
    // The package version advances before the signed artifacts are published. Keep public links on the
    // release advertised in the install guide until all three installers are available.
    const install = readFileSync(path.join(REPO, 'docs/INSTALL.md'), 'utf8');
    const version = /\[Lanka (\d+\.\d+\.\d+) release\]/.exec(install)?.[1];
    expect(version).toBeDefined();
    const readme = readFileSync(path.join(REPO, 'README.md'), 'utf8');
    expect(html).toContain(`Lanka ${version} · Mac and Windows`);
    expect(readme).toContain(`Download Lanka ${version}`);
    const tag = `${REPO_URL}/releases/tag/v${version}`;
    const base = `${REPO_URL}/releases/download/v${version}`;
    for (const page of [html, readme, install]) {
      expect(page).toContain(tag);
      expect(page).toContain(`${base}/SHA256SUMS`);
    }
    for (const suffix of ['aarch64.dmg', 'x64-setup.exe', 'arm64-setup.exe']) {
      const url = `${base}/Lanka_${version}_${suffix}`;
      expect(attrs('a', 'href').filter((href) => href === url)).toHaveLength(2);
      expect(readme.split(url)).toHaveLength(3);
      expect(install).toContain(url);
    }
  });

  it('points in-page links at ids that exist', () => {
    for (const href of attrs('a', 'href').filter((h) => h.startsWith('#'))) expect(html, href).toContain(`id="${href.slice(1)}"`);
    for (const use of [...html.matchAll(/<use href="#([^"]+)"/g)].map((m) => m[1]!)) expect(html, use).toContain(`<symbol id="${use}"`);
  });

  it('shows every feature panel, light and dark, at both widths', () => {
    for (const feature of FEATURES) {
      for (const theme of ['', '-dark']) {
        expect(html).toContain(`img/feature-${feature}${theme}-${SMALL}.jpg ${SMALL}w, img/feature-${feature}${theme}.jpg 2240w`);
        expect(existsSync(path.join(out, `img/feature-${feature}${theme}-${SMALL}.jpg`))).toBe(true);
      }
    }
  });

  it('gives every picture alt text and its size', () => {
    const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
    expect(imgs.length).toBe(FEATURES.length + 3);
    for (const img of imgs) {
      expect(img, img).toMatch(/\salt="[^"]+"/);
      expect(img, img).toMatch(/\swidth="\d+" height="\d+"/);
    }
  });

  it('has one h1 and never skips a heading level', () => {
    const levels = [...html.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
    expect(levels.filter((l) => l === 1)).toHaveLength(1);
    expect(levels[0]).toBe(1);
    levels.forEach((level, i) => {
      if (i > 0) expect(level - levels[i - 1]!, `h${levels[i - 1]} then h${level}`).toBeLessThanOrEqual(1);
    });
  });

  it('carries the tagline and the fonts with their licences', () => {
    expect(html).toContain('<h1 id="hero-title">Plan, spec and track engineering projects on one live canvas.</h1>');
    for (const font of ['inter', 'jetbrains-mono']) expect(existsSync(path.join(out, `fonts/${font}-LICENSE.txt`))).toBe(true);
    expect(readFileSync(path.join(out, 'fonts/inter-LICENSE.txt'), 'utf8')).toMatch(/SIL OPEN FONT LICENSE/i);
  });
});
