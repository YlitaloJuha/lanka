// Fails when any dependency (production or development, npm packages and the Rust crates) isn't under an open licence.
// Run: `pnpm licence-check` (CI too). Without cargo the crates are skipped, with a note.
// Lanka uses open licences only, never anything that needs a commercial licence (CONTRIBUTING.md).
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Open licences Lanka may use (SPDX ids). Copyleft ones carry duties, noted in the third-party notices. */
export const OPEN_LICENCES = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'BlueOak-1.0.0',
  'Unlicense',
  'CC0-1.0',
  'CC-BY-4.0',
  'Zlib',
  'Unicode-3.0',
  'BSL-1.0',
  'Python-2.0',
  'OFL-1.1',
  'MPL-2.0',
  'EPL-2.0',
  'LGPL-2.1-or-later',
  'LGPL-3.0-only',
  'LGPL-3.0-or-later',
]);

/** Packages whose licence field isn't an SPDX id but whose licence was read and found open: name → why. */
export const REVIEWED: Record<string, string> = {
  // Mozilla's CA roots as data, through rustls-platform-verifier (the engine's TLS and Tauri's, for systems without a verifier of their own)
  'webpki-roots (crate)': 'CDLA-Permissive-2.0 permits sharing the trust anchors with the agreement included in host notices',
  'webpki-root-certs (crate)': 'CDLA-Permissive-2.0: a permissive open data licence, keep the notice; no commercial conditions',
};

/** True when an SPDX expression (`A`, `(A OR B)`, `A AND B`, `A WITH exception`) leaves Lanka on open licences. */
export function isOpen(expr: string): boolean {
  const tokens = expr.replace(/[()]/g, (m) => ` ${m} `).trim().split(/\s+/);
  let i = 0;
  const atom = (): boolean => {
    const t = tokens[i++];
    if (t === undefined) throw new Error('ends early');
    if (t === '(') {
      const v = or();
      if (tokens[i++] !== ')') throw new Error('unclosed');
      return v;
    }
    if (tokens[i] === 'WITH') i += 2;
    return OPEN_LICENCES.has(t);
  };
  const and = (): boolean => {
    let v = atom();
    while (tokens[i] === 'AND') {
      i++;
      v = atom() && v;
    }
    return v;
  };
  const or = (): boolean => {
    let v = and();
    while (tokens[i] === 'OR') {
      i++;
      v = and() || v;
    }
    return v;
  };
  try {
    return or() && i === tokens.length;
  } catch {
    return false;
  }
}

interface Pkg {
  name: string;
  versions: string[];
  license: string;
}

/** Cargo's licence field as SPDX: older crates write `MIT/Apache-2.0` for `MIT OR Apache-2.0`. */
export const cargoLicence = (license: string | null) => (license ?? '').split('/').map((l) => l.trim()).join(' OR ');

/** The workspace's crates (the engine, host and desktop app, and what they pull in), the workspace's own aside; none without cargo. */
export function cargoPackages(root: string): Pkg[] | undefined {
  let out: string;
  try {
    out = execFileSync('cargo', ['metadata', '--format-version', '1', '--locked'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return undefined;
  }
  const meta = JSON.parse(out) as { packages: { name: string; version: string; license: string | null; source: string | null }[] };
  return meta.packages.filter((p) => p.source).map((p) => ({ name: `${p.name} (crate)`, versions: [p.version], license: cargoLicence(p.license) }));
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const listed = JSON.parse(execFileSync('pnpm', ['-r', 'licenses', 'list', '--json'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 })) as Record<string, Pkg[]>;
  const crates = cargoPackages(root);
  if (crates) for (const c of crates) (listed[c.license] ??= []).push(c);
  else console.log('No cargo here: the Rust crates are not checked.');
  const all = Object.values(listed).flat();
  const bad = all.filter((p) => !isOpen(p.license) && !REVIEWED[p.name]);
  console.log(`Licences of ${all.length} packages (production and development):`);
  for (const [licence, pkgs] of Object.entries(listed).sort((a, b) => b[1].length - a[1].length)) console.log(`  ${String(pkgs.length).padStart(4)}  ${licence}`);
  if (!bad.length) return console.log('Every package is under an open licence.');
  console.error(`\n${bad.length} not on the open list (scripts/licences.ts): read their licence, then add it to OPEN_LICENCES or REVIEWED, or drop the package:`);
  for (const p of bad) console.error(`  ${p.name}@${p.versions.join(', ')}: ${p.license}`);
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
