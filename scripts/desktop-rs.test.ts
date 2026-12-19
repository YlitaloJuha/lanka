import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';

test('desktop packaging passes updater JSON and paths to the Tauri CLI verbatim', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'Lanka build '));
  try {
    const cli = path.join(dir, 'node_modules/@tauri-apps/cli');
    mkdirSync(cli, { recursive: true });
    mkdirSync(path.join(dir, 'apps/desktop-rs'), { recursive: true });
    mkdirSync(path.join(dir, 'scripts'));
    copyFileSync(path.join(import.meta.dirname, 'desktop-rs.ts'), path.join(dir, 'scripts/desktop-rs.ts'));
    writeFileSync(path.join(dir, 'scripts/mac-dmg.ts'), 'export function buildDmg() { throw Error("Unexpected DMG"); }');
    writeFileSync(path.join(cli, 'tauri.js'), 'console.log(JSON.stringify(process.argv.slice(2)))');
    const extra = JSON.stringify({ productName: 'Lanka & tools' });
    const result = spawnSync(process.execPath, ['scripts/desktop-rs.ts', 'build', '--no-bundle', '--', '--bundles', 'nsis', '--config', extra], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, APPLE_SIGNING_IDENTITY: 'test', LANKA_DEV_BUILD: '0', TAURI_SIGNING_PRIVATE_KEY: 'test', LANKA_UPDATER_PUBKEY: 'sample+/==' },
    });
    expect(result.status, result.stderr).toBe(0);
    const args = JSON.parse(result.stdout);
    expect(args).toEqual(['build', '--config', 'tauri.bundle.conf.json', '--config', expect.any(String), '--bundles', 'nsis', '--config', extra]);
    expect(JSON.parse(args[4])).toEqual({ bundle: { createUpdaterArtifacts: true }, plugins: { updater: { pubkey: 'sample+/==', endpoints: [] } } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
