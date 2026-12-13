// Writes apps/web/public/third-party-notices.txt: every production dependency with its licence text; and
// apps/host-rs/, apps/engine-rs/ and apps/desktop-rs/third-party-notices.txt: the crates the Rust host, engine and desktop
// app are built from (the desktop app bundles the Rust engine, so its notices list the engine's crates too).
// Run after dependency changes: `node scripts/notices.ts`. About → Third-party notices links to it.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

interface Pkg {
  name: string;
  versions: string[];
  paths: string[];
  license: string;
  author?: string;
  homepage?: string;
}

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'apps/web/public/third-party-notices.txt');
const listed = JSON.parse(execFileSync('pnpm', ['-r', 'licenses', 'list', '--prod', '--json'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 })) as Record<string, Pkg[]>;

const all = Object.values(listed).flat().sort((a, b) => a.name.localeCompare(b.name));
const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.(md|txt|markdown))?$/i;
const lf = (s: string) => s.replace(/\r\n?/g, '\n');

function licenceText(p: Pkg): string {
  const dir = p.paths[0];
  if (!dir || !existsSync(dir)) return '';
  const files = readdirSync(dir)
    .filter((f) => LICENSE_FILE.test(f))
    .sort()
    .map((f) => readFileSync(path.join(dir, f), 'utf8').trim())
    .join('\n\n');
  return files;
}

// Packages without a licence file: who holds the copyright (the icon packs name it in info.json), and the licence's standard text once at the end
function holderOf(p: Pkg): string | undefined {
  if (p.author) return p.author;
  const info = p.paths[0] && path.join(p.paths[0], 'info.json');
  return info && existsSync(info) ? (JSON.parse(readFileSync(info, 'utf8')) as { author?: { name?: string } }).author?.name : undefined;
}
const MIT_TEXT = `MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
const STANDARD: Record<string, string> = { MIT: MIT_TEXT, 'Apache-2.0': readFileSync(path.join(root, 'scripts/licence-texts/Apache-2.0.txt'), 'utf8').trim() };
const used = new Set<string>();

function missingText(p: Pkg): string {
  const holder = holderOf(p);
  if (p.license === 'CC0-1.0') return `(No licence file in the package. ${holder ?? 'Its author'} dedicated it to the public domain: https://creativecommons.org/publicdomain/zero/1.0/)`;
  if (!STANDARD[p.license]) return '(No licence file in the package; see its homepage.)';
  used.add(p.license);
  return `Copyright ${holder ?? 'its authors'}. No licence file in the package: the standard ${p.license} text is at the end of this file.`;
}

const counts = new Map<string, number>();
for (const p of all) counts.set(p.license, (counts.get(p.license) ?? 0) + 1);

const rule = '-'.repeat(78);
const lines = [
  'Lanka: third-party notices',
  '',
  'Lanka includes the open-source software below. Each part keeps its own licence; the texts follow.',
  '',
  'This file lists the web app. The desktop app and the engine it bundles are built from Rust crates, listed with their',
  "licences in the app's own third-party-notices.txt (in its resources); the team host's are beside its source.",
  '',
  'The bundled fonts, Inter and JetBrains Mono, are under the SIL Open Font License 1.1.',
  '',
  'The logos in the Logos icon pack (@iconify-json/logos) are trademarks of their owners. Lanka uses them only to name',
  'their products; they imply no endorsement.',
  '',
  'Licences used:',
  ...[...counts].sort((a, b) => b[1] - a[1]).map(([l, n]) => `  ${l}: ${n}`),
  '',
];
for (const p of all) {
  lines.push(rule, `${p.name} ${p.versions.join(', ')}`, `Licence: ${p.license}`);
  if (p.author) lines.push(`By: ${p.author}`);
  if (p.homepage) lines.push(`Home: ${p.homepage}`);
  const text = licenceText(p);
  lines.push('', text || missingText(p), '');
}
for (const id of used) lines.push(rule, `The ${id} licence (standard text)`, '', STANDARD[id]!, '');
writeFileSync(out, lf(lines.join('\n') + '\n'));
console.log(`${all.length} packages → ${path.relative(root, out)}`);

// --- The Rust crates' notices: <crate folder>/third-party-notices.txt, what each binary is built from (no dev or build-only crates) ---

interface CrateMeta {
  packages: { id: string; name: string; version: string; source: string | null; license: string | null; repository: string | null; manifest_path: string; authors: string[] }[];
  resolve: { root: string | null; nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[] };
}

/** The npm packages a page bundles into a binary, as the web app's notices list them. */
function packageEntries(names: string[]): string[] {
  return all
    .filter((p) => names.includes(p.name))
    .flatMap((p) => [rule, `${p.name} ${p.versions.join(', ')}`, `Licence: ${p.license}`, ...(p.homepage ? [`Home: ${p.homepage}`] : []), '', licenceText(p) || missingText(p), '']);
}

function crateNotices(folder: string, crate: string, title: string, noun: string, more: string[] = [], alsoBuilt: string[] = [], bundled: string[] = []): void {
  let meta: CrateMeta;
  try {
    meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--manifest-path', path.join(root, folder, 'Cargo.toml')], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }));
  } catch {
    console.log(`No cargo here: ${folder}/third-party-notices.txt is left as it is.`);
    return;
  }
  // What `cargo build -p <crate>` builds, its features resolved for it alone (metadata unifies the whole workspace's)
  const own = [crate, ...alsoBuilt].map((c) => meta.packages.find((p) => p.name === c)!.id);
  const built = new Set<string>();
  for (const c of [crate, ...alsoBuilt]) {
    const tree = execFileSync('cargo', ['tree', '-p', c, '-e', 'normal', '--prefix', 'none', '--format', '{p}', '--target', 'all', '--locked'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
    for (const l of tree.split('\n').map((l) => l.replace(/ \(.*$/, '').trim()).filter(Boolean)) built.add(l);
  }
  const shipped = new Set(meta.packages.filter((p) => built.has(`${p.name} v${p.version}`)).map((p) => p.id));
  const crates = meta.packages.filter((p) => shipped.has(p.id) && !own.includes(p.id) && p.source !== null).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  const licence = (l: string | null) => (l ?? '').split('/').map((x) => x.trim()).join(' OR ');
  const crateCounts = new Map<string, number>();
  for (const c of crates) crateCounts.set(licence(c.license), (crateCounts.get(licence(c.license)) ?? 0) + 1);
  const used = new Set<string>();
  const body = [
    `${title} (${folder}): third-party notices`,
    '',
    `The ${noun} is built from the crates below. Each keeps its own licence; the texts follow.${crates.some((c) => c.name === 'libsqlite3-sys') ? ' SQLite (in libsqlite3-sys)\nis in the public domain.' : ''}`,
    ...more,
    '',
    'Licences used:',
    ...[...crateCounts].sort((a, b) => b[1] - a[1]).map(([l, n]) => `  ${l}: ${n}`),
    '',
  ];
  for (const c of crates) {
    const dir = path.dirname(c.manifest_path);
    const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice)([-.].*)?$/i.test(f)).sort();
    body.push(rule, `${c.name} ${c.version}`, `Licence: ${licence(c.license)}`);
    if (c.authors.length) body.push(`By: ${c.authors.join(', ')}`);
    if (c.repository) body.push(`Home: ${c.repository}`);
    const text = files.map((f) => readFileSync(path.join(dir, f), 'utf8').trim()).join('\n\n');
    if (text) body.push('', text, '');
    else {
      const id = licence(c.license).split(' OR ').find((l) => STANDARD[l]);
      if (id) used.add(id);
      body.push('', id ? `No licence file in the crate: the standard ${id} text is at the end of this file.` : '(No licence file in the crate; see its home.)', '');
    }
  }
  body.push(...packageEntries(bundled));
  for (const id of used) body.push(rule, `The ${id} licence (standard text)`, '', STANDARD[id]!, '');
  const file = path.join(root, folder, 'third-party-notices.txt');
  writeFileSync(file, lf(body.join('\n') + '\n'));
  console.log(`${crates.length} crates → ${path.relative(root, file)}`);
}

crateNotices(
  'apps/host-rs',
  'lanka-host',
  'Lanka host',
  'Rust host',
  ['Its admin page (apps/host-admin) bundles the npm packages listed after the crates, Inter (SIL Open Font License 1.1) among them.'],
  [],
  ['@fontsource-variable/inter', 'lucide-react', 'react', 'react-dom', 'scheduler'],
);
crateNotices('apps/engine-rs', 'lanka-engine', 'Lanka engine', 'Rust engine');
crateNotices(
  'apps/desktop-rs',
  'lanka-desktop',
  'Lanka desktop app',
  'desktop app (with the Rust engine it bundles)',
  ["The web app it serves is built from the packages in the web app's third-party notices, and the icon packs it bundles keep their licences beside them (icon-packs/)."],
  ['lanka-engine'],
);
