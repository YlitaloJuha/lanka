// Tauri's update manifest for a release (apps/desktop-rs/src/updates.rs reads it from the latest release): each
// platform's update file with its minisign signature, as release.yml's desktop-rs job leaves them (desktop-rs.ts names
// the Mac archive `Lanka_<version>_<arch>.app.tar.gz`; the Windows one is the NSIS installer).
//   node scripts/latest-json.ts <folder> <version> > latest.json

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const RELEASES = 'https://github.com/YlitaloJuha/lanka/releases/download';

/** Tauri's platform keys for the files a release holds. */
const PLATFORMS: [RegExp, string][] = [
  [/_aarch64\.app\.tar\.gz$/, 'darwin-aarch64'],
  [/_x64\.app\.tar\.gz$/, 'darwin-x86_64'],
  [/_x64-setup\.exe$/, 'windows-x86_64'],
  [/_arm64-setup\.exe$/, 'windows-aarch64'],
];

export function latestJson(dir: string, version: string, date = new Date().toISOString(), notes = `Lanka ${version}`) {
  const files = readdirSync(dir);
  const platforms: Record<string, { signature: string; url: string }> = {};
  for (const f of files) {
    const key = PLATFORMS.find(([re]) => re.test(f))?.[1];
    if (!key || !files.includes(`${f}.sig`)) continue;
    platforms[key] = { signature: readFileSync(path.join(dir, `${f}.sig`), 'utf8').trim(), url: `${RELEASES}/v${version}/${encodeURIComponent(f)}` };
  }
  if (!Object.keys(platforms).length) throw new Error(`No signed update in ${dir}`);
  return { version, notes, pub_date: date, platforms };
}

if (import.meta.main) {
  const [dir, version] = process.argv.slice(2);
  if (!dir || !version) throw new Error('node scripts/latest-json.ts <folder> <version>');
  console.log(JSON.stringify(latestJson(dir, version), null, 2));
}
