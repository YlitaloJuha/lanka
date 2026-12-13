// Makes a large test canvas straight in a library folder: `node scripts/big-canvas.ts [library] [notes]`.
// Mixed notes (headings, lists, tables, code, Lanka syntax, a diagram every 25) and a file every 50. Admins see it.

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { encodeManifest, FORMAT_VERSION, isoNow, newId, type BlockManifest, type CanvasManifest } from '../packages/core/src/canvases/format.ts';

const library = path.resolve(process.argv[2] ?? 'data/library');
const count = Number(process.argv[3] ?? 500);
const title = `Big Canvas ${count}`;
const dir = path.join(library, title);
const now = isoNow();
const style = { hideHeader: false, isCollapsed: false, isLocked: false };

const bodies = [
  (i: number) => `# Note ${i}\n\nA short paragraph with **bold**, _italic_ and \`code\`. See note ${i + 1}.\n\n- one\n- two\n- three`,
  (i: number) => `## Budget ${i}\n\n@rent${i} = 1200\n@food${i} = 450 + ${i}\n@total${i} = @rent${i} + @food${i}\n\nMonthly: !(total${i} = rent${i} * 12)`,
  (i: number) => `### Table ${i}\n\n| Item | Qty | Price |\n|---|---|---|\n| Pens | 4 | 2.50 |\n| Paper | 1 | 6.00 |\n| Tape | 2 | 3.20 |`,
  (i: number) => `Task list ${i}\n\n- [x] draft\n- [ ] review\n- [ ] ship\n\n> [!tip] Keep it short.`,
  (i: number) => `\`\`\`ts\nexport function f${i}(x: number) {\n  return x * ${i};\n}\n\`\`\``,
];
const diagram = (i: number) => `Flow ${i}\n\n\`\`\`mermaid\ngraph LR\n  A${i}[Idea] --> B${i}[Draft] --> C${i}[Review]\n  B${i} --> D${i}[Ship]\n\`\`\``;

const blocks: BlockManifest[] = [];
const files: [string, string][] = [];
const texts: [string, string][] = [];
const cols = Math.ceil(Math.sqrt(count));
for (let i = 0; i < count; i++) {
  const id = newId();
  const x = (i % cols) * 340;
  const y = Math.floor(i / cols) * 300;
  const base = { id, x, y, h: 0, z: i, pinnedToFront: false, createdAt: now, updatedAt: now, markdownMode: 'auto', style };
  if (i % 50 === 49) {
    const content = `files/${id}.csv`;
    const data = `name,value\n${Array.from({ length: 20 }, (_, k) => `row${k},${k * i}`).join('\n')}\n`;
    files.push([content, data]);
    blocks.push({ ...base, type: 'file', w: 260, content, file: { fileName: `data-${i}.csv`, fileType: 'csv', fileSize: Buffer.byteLength(data), mime: 'text/csv' } });
    continue;
  }
  const content = `text/${id}.md`;
  texts.push([content, i % 25 === 24 ? diagram(i) : bodies[i % bodies.length]!(i)]);
  blocks.push({ ...base, type: 'smartNode', w: 300, content, ...(i % 5 === 0 ? { text: { title: `Note ${i}` } } : {}) });
}

const manifest: CanvasManifest = {
  format: FORMAT_VERSION,
  id: newId(),
  title,
  createdAt: now,
  updatedAt: now,
  isPinned: false,
  viewport: { centerX: 0, centerY: 0, zoom: 1 },
  overrides: {},
  groups: [],
  blocks,
};

await mkdir(path.join(dir, 'text'), { recursive: true });
await mkdir(path.join(dir, 'files'), { recursive: true });
for (const [rel, data] of [...texts, ...files]) await writeFile(path.join(dir, rel), data);
await writeFile(path.join(dir, 'canvas.json'), encodeManifest(manifest));
console.log(`${dir}: ${texts.length} notes, ${files.length} files`);
