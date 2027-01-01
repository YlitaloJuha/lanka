// Check or prepare a local release. Only a separate tag push publishes it.

import { execFileSync } from 'node:child_process';
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const CHANGELOG = path.join(root, 'docs/CHANGELOG.md');
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

/** Validate every target before editing any file. */
function versions(version: string) {
  const files = new Map<string, string>();
  const wrong: string[] = [];
  const check = (file: string, current: string) => {
    if (current !== version) wrong.push(`${file} (${current})`);
  };
  const packages = globSync(['apps/*/package.json', 'packages/*/package.json'], { cwd: root });
  for (const file of ['package.json', ...packages, 'apps/desktop-rs/tauri.conf.json']) {
    const text = read(file);
    const current = JSON.parse(text).version;
    if (typeof current !== 'string' || !SEMVER.test(current)) fail(`Missing or invalid version in ${file}`);
    check(file, current);
    const updated = text.replace(/("version"\s*:\s*")[^"]+"/, `$1${version}"`);
    if (JSON.parse(updated).version !== version) fail(`Cannot update ${file}`);
    files.set(file, updated);
  }

  const compose = read('compose.image.yaml');
  const pin = /(ghcr\.io\/ylitalojuha\/lanka-host:)([^}\s]+)}/;
  const current = pin.exec(compose)?.[2];
  if (!current || !SEMVER.test(current)) fail('Missing or invalid image version in compose.image.yaml');
  check('compose.image.yaml', current);
  files.set('compose.image.yaml', compose.replace(pin, (_, prefix: string) => prefix + version + '}'));

  const metadata = execFileSync('cargo', ['metadata', '--format-version', '1', '--offline', '--no-deps'], { cwd: root, encoding: 'utf8' });
  const { packages: crates } = JSON.parse(metadata) as { packages: { name: string; version: string; manifest_path: string }[] };
  const local = new Set<string>();
  for (const crate of crates) {
    const file = path.relative(root, crate.manifest_path).split(path.sep).join('/');
    check(file, crate.version);
    local.add(crate.name);
    const text = read(file);
    const field = /(^\[package\][^[]*?^version\s*=\s*")([^"]+)"/m;
    if (field.exec(text)?.[2] !== crate.version) fail(`Cannot locate package version in ${file}`);
    files.set(file, text.replace(field, `$1${version}"`));
  }
  const lock = read('Cargo.lock').split(/(?=^\[\[package\]\])/m).map((block) => {
    const name = /^name = "([^"]+)"/m.exec(block)?.[1];
    if (!name || !local.has(name) || /^source = /m.test(block)) return block;
    const field = /^version = "([^"]+)"/m;
    const current = field.exec(block)?.[1];
    if (!current) fail(`Missing version in Cargo.lock for ${name}`);
    local.delete(name);
    check(`Cargo.lock: ${name}`, current);
    return block.replace(field, `version = "${version}"`);
  });
  if (local.size) fail(`Missing from Cargo.lock: ${[...local].join(', ')}`);
  files.set('Cargo.lock', lock.join(''));
  return { files, wrong };
}

/** The changelog section for a version: from its heading to the next one. */
function notes(version: string): string {
  const text = readFileSync(CHANGELOG, 'utf8');
  const heading = `## ${version}`;
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line === heading || line.startsWith(heading + ' '));
  if (start < 0) fail(`CHANGELOG.md has no "## ${version}" section`);
  // The full development history can be much longer than a release description.
  const next = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  const body = lines.slice(start + 1, next < 0 ? undefined : next).join('\n');
  return body.split('<!-- end release notes -->', 1)[0]!.trim() + '\n';
}

const [flag, arg] = process.argv.slice(2);

if (flag === '--check') {
  if (!arg || !SEMVER.test(arg)) fail('Usage: node scripts/release.ts --check <version>');
  const { wrong } = versions(arg);
  if (wrong.length) fail(`Not at ${arg}: ${wrong.join(', ')}`);
  notes(arg);
  console.log(`All packages at ${arg}, with changelog notes`);
} else if (flag === '--notes') {
  if (!arg || !SEMVER.test(arg)) fail('Usage: node scripts/release.ts --notes <version>');
  process.stdout.write(notes(arg));
} else {
  const version = flag;
  if (!version || !SEMVER.test(version)) fail('Usage: node scripts/release.ts <version>, e.g. 0.2.0');
  if (git('status', '--porcelain')) fail('Commit or stash your changes first');
  if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') fail('Release from main');
  if (git('tag', '--list', `v${version}`)) fail(`v${version} already exists`);
  const text = readFileSync(CHANGELOG, 'utf8');
  const lines = text.split('\n');
  const index = lines.findIndex((line) => line.trimEnd() === `## ${version}` || line.trimEnd() === `## ${version} — not released yet`);
  if (index < 0) fail(`Write a "## ${version}" section in CHANGELOG.md first`);
  for (const [file, text] of versions(version).files) writeFileSync(path.join(root, file), text);
  lines[index] = `## ${version} — ${new Date().toISOString().slice(0, 10)}${lines[index]!.endsWith('\r') ? '\r' : ''}`;
  writeFileSync(CHANGELOG, lines.join('\n'));
  git('commit', '-am', `Release ${version}`);
  const tag = `v${version}`;
  git('tag', '-a', tag, '-m', `Lanka ${version}`);
  console.log(`Created local tag ${tag}. Merge the release commit through a pull request before pushing the tag. See docs/DEVELOPING.md.`);
}
