// The Tauri app's update manifest (latest-json.ts): every platform's signed archive in the release's files, named for the release.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { latestJson } from './latest-json.ts';

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('latest.json', () => {
  it('names each platform’s archive at the release, with its signature', () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'lanka-latest-'));
    for (const [f, text] of [
      ['Lanka_1.2.3_aarch64.app.tar.gz', 'mac'],
      ['Lanka_1.2.3_aarch64.app.tar.gz.sig', 'MACSIG\n'],
      ['Lanka_1.2.3_x64-setup.exe', 'win'],
      ['Lanka_1.2.3_x64-setup.exe.sig', 'WINSIG'],
      ['Lanka_1.2.3_aarch64.dmg', 'dmg'],
    ]) writeFileSync(path.join(dir, f!), text!);
    const json = latestJson(dir, '1.2.3', '2026-12-01T00:00:00.000Z', 'Notes');
    expect(json).toEqual({
      version: '1.2.3',
      notes: 'Notes',
      pub_date: '2026-12-01T00:00:00.000Z',
      platforms: {
        'darwin-aarch64': { signature: 'MACSIG', url: 'https://github.com/YlitaloJuha/lanka/releases/download/v1.2.3/Lanka_1.2.3_aarch64.app.tar.gz' },
        'windows-x86_64': { signature: 'WINSIG', url: 'https://github.com/YlitaloJuha/lanka/releases/download/v1.2.3/Lanka_1.2.3_x64-setup.exe' },
      },
    });
  });

  it('fails without a signed archive: an unsigned build updates nobody', () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'lanka-latest-'));
    writeFileSync(path.join(dir, 'Lanka_1.2.3_aarch64.app.tar.gz'), 'mac');
    expect(() => latestJson(dir, '1.2.3')).toThrow('No signed update');
  });
});
