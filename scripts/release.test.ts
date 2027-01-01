import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

let dir: string;
const json = ['package.json', 'apps/web/package.json', 'packages/core/package.json', 'apps/host-admin/package.json', 'apps/mcp-views/package.json', 'apps/desktop-rs/tauri.conf.json'];
const crates = ['apps/desktop-rs', 'apps/engine-rs', 'apps/host-rs', 'crates/lanka-sync'];
const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');
const put = (file: string, value: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), value);
};
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
const run = (...args: string[]) => spawnSync(process.execPath, ['scripts/release.ts', ...args], { cwd: dir, encoding: 'utf8', env });
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env }).trim();

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'lanka-release-'));
  mkdirSync(path.join(dir, 'scripts'));
  copyFileSync(path.join(import.meta.dirname, 'release.ts'), path.join(dir, 'scripts/release.ts'));
  copyFileSync(path.join(import.meta.dirname, '../rust-toolchain.toml'), path.join(dir, 'rust-toolchain.toml'));
  put('docs/CHANGELOG.md', '## 1.2.3 — not released yet\n\nExample change.\n\n## 1.2.2\nOld notes.\n');
  put('compose.image.yaml', '    image: ${LANKA_HOST_IMAGE:-ghcr.io/ylitalojuha/lanka-host:1.2.3}\n');
  for (const file of json) put(file, '{"type": "module", "version": "1.2.3"}\n');
  put('Cargo.toml', '[workspace]\nresolver = "3"\nmembers = ' + JSON.stringify(crates) + '\n');
  const entries = crates.map((folder) => {
    const name = 'lanka-' + path.basename(folder).replace('-rs', '').replace('lanka-', '');
    const fields = 'name = "' + name + '"\nversion = "1.2.3"\n';
    put(folder + '/Cargo.toml', '[package]\n' + fields + '\nedition = "2024"\n');
    put(folder + '/src/lib.rs', '');
    return '[[package]]\n' + fields;
  });
  put('Cargo.lock', 'version = 4\n\n' + entries.join('\n') + '\n[[package]]\nname = "other"\nversion = "1.2.3"\n');
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Release test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'tag.gpgsign', 'false');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('reports every mismatched manifest and stale local lock entry without writing', () => {
  const files = ['compose.image.yaml', json[3]!, json[4]!, ...crates.map((c) => c + '/Cargo.toml'), 'Cargo.lock'];
  for (const f of files) put(f, read(f).replace('1.2.3', '1.2.2'));
  const check = run('--check', '1.2.3');
  expect(check.status).toBe(1);
  for (const f of files) {
    expect(check.stderr).toContain(f);
    expect(read(f)).toContain('1.2.2');
  }
});

it('refuses to partially update when a local crate is missing from the lockfile', () => {
  put('Cargo.lock', read('Cargo.lock').replace('lanka-host', 'other-host'));
  git('add', '.');
  git('commit', '-qm', 'Fixture');
  expect(run('--check', '1.2.3').status).toBe(1);
  expect(run('1.2.3').status).toBe(1);
  expect(git('status', '--porcelain')).toBe('');
  expect(git('tag', '--list')).toBe('');
  expect(run('--notes', '1.2.3').stdout).toBe('Example change.\n');
});

it('updates versions and only local lock entries in a disposable repository', () => {
  const external = '[[package]]\nname = "lanka-host"\nversion = "1.1.0"\nsource = "registry+https://example.invalid"\n';
  put('Cargo.lock', read('Cargo.lock').replace('[[package]]', external + '\n[[package]]'));
  put('docs/CHANGELOG.md', '## 1.2.4\n\nFix.\n\n' + read('docs/CHANGELOG.md'));
  git('add', '.');
  git('commit', '-qm', 'Fixture');
  const release = run('1.2.4');
  expect(release.status, release.stderr).toBe(0);
  for (const f of [...json, ...crates.map((c) => c + '/Cargo.toml')]) expect(read(f)).toContain('1.2.4');
  expect(read('compose.image.yaml')).toContain('${LANKA_HOST_IMAGE:-ghcr.io/ylitalojuha/lanka-host:1.2.4}');
  expect(read('Cargo.lock').match(/version = "1\.2\.4"/g)).toHaveLength(4);
  expect(read('Cargo.lock')).toContain('name = "other"\nversion = "1.2.3"');
  expect(read('Cargo.lock')).toContain(external);
  expect(run('--check', '1.2.4').status).toBe(0);
  expect(git('tag', '--list')).toBe('v1.2.4');
  expect(git('status', '--porcelain')).toBe('');
});

it('publishes the summary and retains the detailed changelog', () => {
  const full = '## 1.2.3\n\nSummary.\n\n<!-- end release notes -->\n\nFull history.\n';
  put('docs/CHANGELOG.md', full);
  expect(run('--notes', '1.2.3').stdout).toBe('Summary.\n');
  expect(read('docs/CHANGELOG.md')).toBe(full);
});

it('matches only the requested version and handles an empty section or Windows line endings', () => {
  put('docs/CHANGELOG.md', '## 1.2.30\r\nLater.\r\n## 1.2.3 — 2026-01-01\r\nSelected.\r\n## 1.2.2\r\n');
  expect(run('--notes', '1.2.3').stdout).toBe('Selected.\n');
  expect(run('--notes', '1.2.2').stdout).toBe('\n');
  expect(run('--notes', '1.2').status).toBe(1);
  expect(run('--notes').status).toBe(1);
});
