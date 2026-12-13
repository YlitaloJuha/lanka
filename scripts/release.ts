// Releases. `node scripts/release.ts 0.2.0` sets every package's version, dates the changelog entry, commits
// "Release 0.2.0" and tags v0.2.0; `git push origin main v0.2.0` then publishes it (.github/workflows/release.yml, which
// Tauri's update files go with). `--check <version>`: every package has it (CI on a tag). `--notes <version>`:
// that version's changelog section.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const PACKAGES = ['package.json', 'apps/web/package.json', 'packages/core/package.json', 'apps/desktop-rs/tauri.conf.json'];
const CHANGELOG = path.join(root, 'docs/CHANGELOG.md');
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const versionOf = (file: string) => (JSON.parse(readFileSync(path.join(root, file), 'utf8')) as { version?: string }).version;

/** The changelog section for a version: from its heading to the next one. */
function notes(version: string): string {
  const text = readFileSync(CHANGELOG, 'utf8');
  const start = text.search(new RegExp(`^## ${version.replace(/\./g, '\\.')}( |$)`, 'm'));
  if (start < 0) fail(`CHANGELOG.md has no "## ${version}" section`);
  const rest = text.slice(start);
  const next = rest.slice(3).search(/^## /m);
  return (next < 0 ? rest : rest.slice(0, next + 3)).replace(/^## .*\n/, '').trim() + '\n';
}

const [flag, arg] = process.argv.slice(2);

if (flag === '--check') {
  const wrong = PACKAGES.filter((f) => versionOf(f) !== arg);
  if (wrong.length) fail(`Not at ${arg}: ${wrong.map((f) => `${f} (${versionOf(f)})`).join(', ')}`);
  notes(arg!);
  console.log(`All packages at ${arg}, with changelog notes`);
} else if (flag === '--notes') {
  process.stdout.write(notes(arg!));
} else {
  const version = flag;
  if (!version || !SEMVER.test(version)) fail('Usage: node scripts/release.ts <version>, e.g. 0.2.0');
  if (git('status', '--porcelain')) fail('Commit or stash your changes first');
  if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') fail('Release from main');
  if (git('tag', '--list', `v${version}`)) fail(`v${version} already exists`);
  const text = readFileSync(CHANGELOG, 'utf8');
  const heading = new RegExp(`^## ${version.replace(/\./g, '\\.')}( — not released yet)?$`, 'm');
  if (!heading.test(text)) fail(`Write a "## ${version}" section in CHANGELOG.md first`);
  for (const f of PACKAGES) {
    const p = path.join(root, f);
    writeFileSync(p, readFileSync(p, 'utf8').replace(/"version": "[^"]*"/, `"version": "${version}"`));
  }
  writeFileSync(CHANGELOG, text.replace(heading, `## ${version} — ${new Date().toISOString().slice(0, 10)}`));
  git('commit', '-am', `Release ${version}`);
  const tag = `v${version}`;
  git('tag', '-a', tag, '-m', `Lanka ${version}`);
  console.log(`Tagged ${tag}. Publish it with: git push origin main ${tag}`);
}
