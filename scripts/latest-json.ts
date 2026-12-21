// Tauri's update manifest for a release (apps/desktop-rs/src/updates.rs reads it from the latest release): each
// platform's update file with its minisign signature, as release.yml's desktop-rs job leaves them (desktop-rs.ts names
// the Mac archive `Lanka_<version>_<arch>.app.tar.gz`; the Windows one is the NSIS installer).
//   node scripts/latest-json.ts <folder> <version> > latest.json

import { statSync, readFileSync } from 'node:fs';
import path from 'node:path';

const RELEASES = 'https://github.com/YlitaloJuha/lanka/releases/download';

function requireFile(dir: string, file: string) {
  const stat = statSync(path.join(dir, file), { throwIfNoEntry: false });
  if (!stat?.isFile() || !stat.size) throw new Error(`No signed update: missing or empty ${file}`);
}

export function latestJson(dir: string, version: string, date = new Date().toISOString(), notes = `Lanka ${version}`) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a stable version');
  const base = `Lanka_${version}`;
  requireFile(dir, `${base}_aarch64.dmg`);
  const platforms: Record<string, { signature: string; url: string }> = {};
  for (const [key, file] of [
    ['darwin-aarch64', `${base}_aarch64.app.tar.gz`],
    ['windows-x86_64', `${base}_x64-setup.exe`],
    ['windows-aarch64', `${base}_arm64-setup.exe`],
  ] as const) {
    requireFile(dir, file);
    requireFile(dir, file + '.sig');
    const signature = readFileSync(path.join(dir, file + '.sig'), 'utf8').trim();
    if (!signature) throw new Error(`Empty signature for ${file}`);
    platforms[key] = { signature, url: `${RELEASES}/v${version}/${encodeURIComponent(file)}` };
  }
  return { version, notes, pub_date: date, platforms };
}

if (import.meta.main) {
  const [dir, version] = process.argv.slice(2);
  if (!dir || !version) throw new Error('node scripts/latest-json.ts <folder> <version>');
  console.log(JSON.stringify(latestJson(dir, version), null, 2));
}
