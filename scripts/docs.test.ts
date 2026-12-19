// Check paths in the documentation and root guides.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = path.resolve(import.meta.dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'target', 'dist', 'coverage', 'test-results', 'playwright-report', '.claude']);
const TOP = ['apps/', 'packages/', 'docs/', 'scripts/', 'e2e/', '.github/', '.githooks/'];
const SOURCE = /\.(ts|tsx|mts|cjs|css|sh)$/;

// Files made by builds, tests or the running app, named in the docs but never in the repo
const MADE = new Set([
  'apps/web/dist',
  '.claude/launch.json', 'coverage/', 'apps/web/public/third-party-notices.txt',
  'apps/desktop-rs/resources', 'apps/desktop-rs/resources/', 'apps/desktop-rs/binaries', 'apps/desktop-rs/binaries/',
]);

function walk(dir: string, out: string[]): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || (dir === REPO && entry.name === 'data') ||(dir.endsWith(`${path.sep}desktop-rs`) && ['resources', 'binaries', 'gen'].includes(entry.name))) continue;
      out.push(`${path.relative(REPO, path.join(dir, entry.name)).split(path.sep).join('/')}/`);
      walk(path.join(dir, entry.name), out);
    } else out.push(path.relative(REPO, path.join(dir, entry.name)).split(path.sep).join('/'));
  }
  return out;
}

const DOCS = [...readdirSync(path.join(REPO, 'docs')).filter((f) => f.endsWith('.md') && f !== 'CHANGELOG.md').map((f) => `docs/${f}`), 'README.md', 'AGENTS.md', 'CLAUDE.md'];

/** Paths a doc names: backticked words that look like repo files, and relative link targets. */
export function namedPaths(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/`([^`\n]+)`/g)) {
    for (const word of m[1]!.split(/\s+/)) {
      const w = word.replace(/^[('"]+|[)'",;:.]+$/g, '').replace(/:\d+$/, '').replace(/#.*$/, '');
      if (!w || w === '.ts' || w.includes('node_modules') || /[<>*~$@{}=|\\[\]…]/.test(w) || /^(https?:|lanka:|\/)/.test(w) || w.startsWith('-')) continue;
      if (TOP.some((t) => w.startsWith(t)) || SOURCE.test(w)) found.add(w);
    }
  }
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = m[1]!.replace(/#.*$/, '');
    if (target && !target.includes('…') && !/^(https?:|mailto:|#)/.test(target)) found.add(`./${target}`);
  }
  return [...found];
}

describe('docs name files that exist', () => {
  const files = walk(REPO, []);
  const exists = (name: string, doc: string): boolean => {
    if (MADE.has(name)) return true;
    if (name.startsWith('./')) return existsSync(path.join(REPO, path.dirname(doc), name));
    const bare = name.replace(/\/$/, '');
    return files.some((f) => {
      const g = f.replace(/\/$/, '');
      return g === bare || g.endsWith(`/${bare}`);
    });
  };

  for (const doc of DOCS) {
    it(doc, () => {
      const missing = namedPaths(readFileSync(path.join(REPO, doc), 'utf8')).filter((p) => !exists(p, doc));
      expect(missing, `${doc} names files that aren't in the repo`).toEqual([]);
    });
  }

  it('reads backticked paths and links', () => {
    expect(namedPaths('see `apps/host-rs/src/admin/page.rs` and `Nav.tsx`, [x](INSTALL.md#a), `/api/x`, `data/library`, `<p>/x.ts`')).toEqual(['apps/host-rs/src/admin/page.rs', 'Nav.tsx', './INSTALL.md']);
  });
});

it('documents the journal schema used on first launch', () => {
  const version = /^-- user_version (\d+)$/m.exec(readFileSync(path.join(REPO, 'apps/engine-rs/assets/journal.sql'), 'utf8'))?.[1];
  expect(version).toBeDefined();
  expect(readFileSync(path.join(REPO, 'docs/INSTALL.md'), 'utf8')).toContain(`upgrades the journal to schema ${version} on first open`);
});
