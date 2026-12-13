// The rule of Lanka's sections: each section uses only the ones its table names. Today's exceptions are listed, and those lists only shrink.
// What a failure means and what to do: docs/CONTRIBUTING.md, "Sections".

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

const REPO = path.resolve(import.meta.dirname, '..');

// --- Reading imports ---

interface Import {
  spec: string;
  typeOnly: boolean;
  names: string[];
}

const STATEMENT = /^(?:import|export)\s+(type\s+)?(\{[^}]*\}|\*(?:\s+as\s+\w+)?|\w+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+\w+))?)\s+from\s+'([^']+)'/gm;
const BARE = /^import\s+'([^']+)'/gm;
const DYNAMIC = /\bimport\(\s*'([^']+)'\s*\)/g;

function namesIn(clause: string): { names: string[]; allTypes: boolean } {
  const names: string[] = [];
  let allTypes = true;
  const braces = clause.match(/\{([^}]*)\}/);
  for (const raw of braces?.[1]?.split(',') ?? []) {
    const part = raw.trim();
    if (!part) continue;
    const isType = /^type\s/.test(part);
    if (!isType) allTypes = false;
    names.push(part.replace(/^type\s+/, '').split(/\s+as\s+/)[0]!.trim());
  }
  const rest = clause.replace(/\{[^}]*\}/, '').replace(/,/g, ' ').trim();
  if (rest.startsWith('*')) {
    names.push('*');
    allTypes = false;
  } else if (rest) {
    names.push('default');
    allTypes = false;
  }
  return { names, allTypes };
}

function importsIn(text: string): Import[] {
  const found: Import[] = [];
  for (const m of text.matchAll(STATEMENT)) {
    const { names, allTypes } = namesIn(m[2]!);
    found.push({ spec: m[3]!, typeOnly: !!m[1] || (allTypes && names.length > 0), names });
  }
  for (const m of [...text.matchAll(BARE), ...text.matchAll(DYNAMIC)]) found.push({ spec: m[1]!, typeOnly: false, names: [] });
  return found;
}

interface SourceFile {
  text: string;
  imports: { file: string; typeOnly: boolean; names: string[] }[];
  packages: { spec: string; typeOnly: boolean }[];
}

/** A package's source, keyed by path without extension: tests and declarations left out. */
function readPackage(src: string): Map<string, SourceFile> {
  const root = path.join(REPO, src);
  const keys = (readdirSync(root, { recursive: true }) as string[])
    .map((f) => f.split(path.sep).join('/'))
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.endsWith('.d.ts'));
  const known = new Set(keys.map(bare));
  const out = new Map<string, SourceFile>();
  for (const key of keys) {
    const text = readFileSync(path.join(root, key), 'utf8');
    const file: SourceFile = { text, imports: [], packages: [] };
    for (const i of importsIn(text)) {
      if (!i.spec.startsWith('.')) {
        file.packages.push({ spec: i.spec, typeOnly: i.typeOnly });
        continue;
      }
      const target = bare(path.posix.join(path.posix.dirname(key), i.spec));
      if (known.has(target)) file.imports.push({ file: target, typeOnly: i.typeOnly, names: i.names });
    }
    out.set(bare(key), file);
  }
  return out;
}

const bare = (f: string) => f.replace(/\.tsx?$/, '');

type Sections = Record<string, string>;
type Package = Map<string, SourceFile>;

/** File → section from a table of space-separated file names. */
function sectionMap(table: Sections): Map<string, string> {
  const map = new Map<string, string>();
  for (const [section, files] of Object.entries(table)) for (const f of files.split(/\s+/).filter(Boolean)) map.set(f, section);
  return map;
}

/** A file's section from its folder, or from the names that stay at the top. */
function byFolder(folders: string[], top: Record<string, string>): (file: string) => string | undefined {
  const known = new Set(folders);
  return (file) => {
    if (!file.includes('/')) return top[file];
    const folder = file.split('/')[0]!;
    return known.has(folder) ? folder : undefined;
  };
}

function wrongWay(pkg: Package, sectionOf: (file: string) => string | undefined, may: Record<string, string[]>, skip = (_from: string, _to: string, _typeOnly: boolean) => false): string[] {
  const found = new Set<string>();
  for (const [file, { imports }] of pkg) {
    const from = sectionOf(file);
    if (!from) continue;
    for (const i of imports) {
      const to = sectionOf(i.file);
      if (!to || to === from || may[from]?.includes(to) || skip(from, to, i.typeOnly)) continue;
      found.add(`${file} -> ${i.file}`);
    }
  }
  return [...found].sort();
}

/** The found list must equal the known one: a new entry is a wrong turn, a gone one should leave the list. */
function holds(found: string[], known: string[], added: string, gone: string) {
  const list = new Set(known);
  const now = new Set(found);
  expect(found.filter((f) => !list.has(f)), added).toEqual([]);
  expect(known.filter((k) => !now.has(k)), gone).toEqual([]);
}

const WRONG_WAY = "A section uses one it may not. Move the shared thing down. Only add it to the known list if it can't wait: docs/CONTRIBUTING.md, Sections.";
const FIXED = 'Fixed, or the file went: take these out of the known list.';

// --- Core ---

/** A file's section is its folder. index.ts and api.ts stay at the top. */
const CORE_FOLDERS = ['base', 'syntax', 'canvases', 'diagrams', 'git', 'tracking', 'team', 'agents', 'data'];
const coreSection = byFolder(CORE_FOLDERS, { index: 'top', api: 'api' });

const CORE_MAY: Record<string, string[]> = {
  base: [],
  syntax: ['base'],
  canvases: ['base', 'syntax'],
  diagrams: ['base', 'syntax', 'canvases'],
  git: [],
  tracking: ['base', 'syntax', 'canvases', 'diagrams', 'git'],
  team: [],
  agents: ['base', 'syntax', 'canvases', 'diagrams', 'git', 'tracking', 'team'],
  /** The Yjs docs' layouts (project, me): what the engine, the host and the web app share. */
  data: ['base', 'syntax', 'canvases', 'git', 'tracking', 'team', 'api'],
  api: [],
  top: ['base', 'syntax', 'canvases', 'diagrams', 'git', 'tracking', 'team', 'agents', 'data', 'api'],
};

const CORE_KNOWN: string[] = [];

// --- Web ---

/** A file's section is its folder. Only these stay directly in src/: what everything stands on, plus App and main. */
const WEB_TOP: Sections = {
  base: 'api uploads router presence collab desktop sidebar-prefs motion',
  top: 'App main',
};

/** Top to bottom: each uses only those above it. */
const WEB_ORDER = ['base', 'data', 'ui', 'notifications', 'editor', 'shell', 'account', 'onboarding', 'tasks', 'markdown', 'agents', 'hosting', 'projects', 'canvas', 'dev', 'top'];

const WEB_KNOWN: string[] = [];

const webSection = byFolder(WEB_ORDER, Object.fromEntries(sectionMap(WEB_TOP)));

// --- The checks ---

describe('sections', () => {
  let core: Package;
  let web: Package;

  // Everything below stands on this reader
  beforeAll(() => {
    const sample = [
      "import { readFileSync } from 'node:fs';",
      "import type { A } from './a.ts';",
      "import { type B, c as d } from './b.ts';",
      'import {\n  e,\n  type F,\n} from \'./c.ts\';',
      "import { type G } from './d.ts';",
      "import h from './e.ts';",
      "import i, { j } from './f.ts';",
      "import * as k from './g.ts';",
      "export * from './h.ts';",
      "export { l } from './i.ts';",
      "export type { M } from './j.ts';",
      "import './k.css';",
      "// import { no } from './comment.ts';",
      "const s = `\n  import { no } from './indented.ts';\n`;",
      "const n = await import('./l.ts');",
    ].join('\n');
    expect(importsIn(sample)).toEqual([
      { spec: 'node:fs', typeOnly: false, names: ['readFileSync'] },
      { spec: './a.ts', typeOnly: true, names: ['A'] },
      { spec: './b.ts', typeOnly: false, names: ['B', 'c'] },
      { spec: './c.ts', typeOnly: false, names: ['e', 'F'] },
      { spec: './d.ts', typeOnly: true, names: ['G'] },
      { spec: './e.ts', typeOnly: false, names: ['default'] },
      { spec: './f.ts', typeOnly: false, names: ['j', 'default'] },
      { spec: './g.ts', typeOnly: false, names: ['*'] },
      { spec: './h.ts', typeOnly: false, names: ['*'] },
      { spec: './i.ts', typeOnly: false, names: ['l'] },
      { spec: './j.ts', typeOnly: true, names: ['M'] },
      { spec: './k.css', typeOnly: false, names: [] },
      { spec: './l.ts', typeOnly: false, names: [] },
    ]);
    core = readPackage('packages/core/src');
    web = readPackage('apps/web/src');
    expect(core.get('canvases/canvas')?.imports.map((i) => i.file)).toContain('canvases/format');
    expect(web.get('App')?.imports.map((i) => i.file)).toContain('api');
    expect(web.get('canvas/Canvas')?.imports.length).toBeGreaterThan(10);
  });

  describe('core', () => {
    it('every file is in a section', () => {
      expect([...core.keys()].filter((f) => !coreSection(f)), 'This file is outside the section folders. Put it in one: only index.ts and api.ts stay at the top').toEqual([]);
    });

    it('imports go one way, and api.ts is types only, both ways', () => {
      const free = (from: string, to: string, typeOnly: boolean) => typeOnly && (from === 'api' || to === 'api');
      holds(wrongWay(core, coreSection, CORE_MAY, free), CORE_KNOWN, WRONG_WAY, FIXED);
    });
  });

  describe('web', () => {
    it('every file is in a section', () => {
      expect([...web.keys()].filter((f) => !webSection(f)), 'This file is outside the section folders. Put it in one: only what everything stands on stays directly in src/').toEqual([]);
      expect([...sectionMap(WEB_TOP).keys()].filter((f) => !web.has(f)), 'WEB_TOP names files that are gone').toEqual([]);
    });

    it('imports go one way', () => {
      const may = Object.fromEntries(WEB_ORDER.map((s, i) => [s, WEB_ORDER.slice(0, i)]));
      holds(wrongWay(web, webSection, may), WEB_KNOWN, WRONG_WAY, FIXED);
    });
  });
});
