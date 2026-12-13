// What the Rust engine takes from packages/core (apps/engine-rs/assets): the guides at the library's root, the Claude Code
// plugin's texts and the built-in canvas templates. `node scripts/engine-assets.ts` writes them; scripts/engine-assets.test.ts
// fails when they drift. The schemas (`journal.sql`, `index.sql`) are the engine's own files.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { bringSkillBody, KEYWORD_LISTEN, keywordContext, listenSkillBody, specSkillBody } from '../packages/core/src/agents/agent-text.ts';
import { AGENTS_GUIDE, CANVAS_SCHEMA, FORMAT_README } from '../packages/core/src/agents/readme.ts';
import { CANVAS_TEMPLATES, templateContent, templatePreview } from '../packages/core/src/canvases/canvas-templates.ts';

/** What stands for the canvas's name and for today in the built-in templates' sections (the engine puts the real ones in). */
export const TEMPLATE_NAME = 'LANKANAMEPLACEHOLDER';
export const TEMPLATE_TODAY = '2000-01-01';

const root = path.resolve(import.meta.dirname, '..');
export const ASSETS = path.join(root, 'apps/engine-rs/assets');

/** Every asset core defines, by its path under apps/engine-rs/assets. */
export function engineAssets(): Record<string, string> {
  return {
    'library/README.md': FORMAT_README,
    'library/AGENTS.md': AGENTS_GUIDE,
    'library/canvas.schema.json': `${JSON.stringify(CANVAS_SCHEMA, null, 2)}\n`,
    // The Claude Code plugin's texts, with the places Connect fills in (the address's host, the ring's command lines)
    'claude-plugin/spec.md': specSkillBody(),
    'claude-plugin/bring.md': bringSkillBody(),
    'claude-plugin/listen.md': listenSkillBody({ saveRing: '@@SAVE_RING@@', ring: '@@RING@@' }),
    'claude-plugin/keyword-context.txt': keywordContext('@@HOST@@'),
    'claude-plugin/keyword-listen.txt': KEYWORD_LISTEN,
    'templates.json': `${JSON.stringify(
      CANVAS_TEMPLATES.map((t) => ({ id: t.id, title: t.title, description: t.description, sections: t.sections(TEMPLATE_NAME, TEMPLATE_TODAY), preview: templatePreview(templateContent(t, t.title)) })),
      null,
      1,
    )}\n`,
  };
}

/** What apps/engine-rs/assets holds now. */
export function readAssets(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(ASSETS, p).split(path.sep).join('/')] = readFileSync(p, 'utf8');
    }
  };
  try {
    walk(ASSETS);
  } catch {
    // none yet
  }
  return out;
}

if (import.meta.main) {
  for (const [name, text] of Object.entries(engineAssets())) {
    mkdirSync(path.dirname(path.join(ASSETS, name)), { recursive: true });
    writeFileSync(path.join(ASSETS, name), text);
    console.log(`apps/engine-rs/assets/${name}`);
  }
}
