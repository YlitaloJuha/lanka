// The Tauri app (apps/desktop-rs), with cargo from ~/.cargo/bin when it isn't on PATH:
//   node scripts/desktop-rs.ts build [--no-bundle] [--debug] [-- <tauri build args>]
//       the web app and the Rust engine (`cargo build --release -p lanka-engine`, debug with --debug) staged for the bundle
//       (apps/desktop-rs/binaries/lanka-engine-<triple>, resources/web, resources/icon-packs), then `tauri build`:
//       target/release/bundle/macos/Lanka.app and the DMG on a Mac, the NSIS installer on Windows. With
//       TAURI_SIGNING_PRIVATE_KEY (the owner's secret, release.yml) it signs the update archives too and builds
//       LANKA_UPDATER_PUBKEY in. LANKA_DEV_BUILD=1: Lanka Dev, its own id and data folder, no keychain, no lanka: links and
//       no updates (apps/desktop-rs/src/paths.rs `DEV_BUILD`).
//   node scripts/desktop-rs.ts stage [--debug]
//       only the staging above (scripts/desktop-rs-update-test.ts builds with tauri itself)
//   node scripts/desktop-rs.ts test [--no-bundle] [playwright args]
//       the web app, the engine, an `--features e2e` build, then e2e/desktop-rs.

import { buildDmg } from './mac-dmg.ts';
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const desktop = path.join(root, 'apps/desktop-rs');
const env = { ...process.env, PATH: [path.join(os.homedir(), '.cargo', 'bin'), process.env.PATH].join(path.delimiter) };
const run = (cmd: string, args: string[], cwd = root, more: NodeJS.ProcessEnv = {}) => execFileSync(cmd, args, { cwd, stdio: 'inherit', env: { ...env, ...more }, shell: process.platform === 'win32' });

/** The icon packs the engine reads for diagrams (apps/engine-rs/src/native/media/icons.rs `BUNDLED`). */
const ICON_PACKS = ['logos', 'mdi', 'carbon'];

const hostTriple = () => /^host: (.+)$/m.exec(execFileSync('rustc', ['-vV'], { env, encoding: 'utf8' }))![1]!;

/** Where `@iconify-json/<pack>` is installed (pnpm links it where it's a dependency). */
function packFolder(pack: string): string {
  const found = ['.', 'apps/web'].map((d) => path.join(root, d, 'node_modules/@iconify-json', pack)).find((d) => existsSync(d));
  if (!found) throw new Error(`@iconify-json/${pack} is not installed: pnpm install`);
  return found;
}

/** The web app and the icon packs as resources, the engine as the externalBin Tauri names by target triple. */
function stage(release: boolean) {
  run('pnpm', ['--filter', '@lanka/web', 'build'], root, { NODE_ENV: 'production' });
  run('cargo', ['build', ...(release ? ['--release'] : []), '-p', 'lanka-engine']);
  const exe = process.platform === 'win32' ? '.exe' : '';
  mkdirSync(path.join(desktop, 'binaries'), { recursive: true });
  copyFileSync(path.join(root, 'target', release ? 'release' : 'debug', `lanka-engine${exe}`), path.join(desktop, 'binaries', `lanka-engine-${hostTriple()}${exe}`));
  const resources = path.join(desktop, 'resources');
  rmSync(resources, { recursive: true, force: true });
  cpSync(path.join(root, 'apps/web/dist'), path.join(resources, 'web'), { recursive: true });
  for (const pack of ICON_PACKS) {
    const from = packFolder(pack);
    mkdirSync(path.join(resources, 'icon-packs', pack), { recursive: true });
    for (const f of readdirSync(from).filter((n) => n === 'icons.json' || /^licen[cs]e/i.test(n))) copyFileSync(path.join(from, f), path.join(resources, 'icon-packs', pack, f));
  }
}

const [command, ...rest] = process.argv.slice(2);
const flag = (f: string) => {
  const at = rest.indexOf(f);
  if (at < 0) return false;
  rest.splice(at, 1);
  return true;
};

if (command === 'stage') {
  stage(!flag('--debug'));
} else if (command === 'build') {
  const debug = flag('--debug');
  if (!flag('--no-bundle')) stage(!debug);
  const dash = rest.indexOf('--');
  const extra = dash >= 0 ? rest.slice(dash + 1) : [];
  const signing = !!process.env.TAURI_SIGNING_PRIVATE_KEY;
  // The bundler asks for the updater's section when it signs; the app sets its own at start (app.rs)
  const updater = { bundle: { createUpdaterArtifacts: true }, plugins: { updater: { pubkey: process.env.LANKA_UPDATER_PUBKEY ?? '', endpoints: [] } } };
  const dev = process.env.LANKA_DEV_BUILD === '1';
  const devConfig = { productName: 'Lanka Dev', identifier: 'io.github.ylitalojuha.lanka.dev', plugins: { 'deep-link': { desktop: { schemes: ['lanka-dev'] } } } };
  // Have Tauri sign the whole local bundle, including the sidecar, before it creates any updater archive.
  const localMac = process.platform === 'darwin' && !process.env.APPLE_CERTIFICATE && !process.env.APPLE_SIGNING_IDENTITY;
  const configs = ['tauri.bundle.conf.json', ...(localMac ? [JSON.stringify({ bundle: { macOS: { signingIdentity: '-' } } })] : []), ...(signing && !dev ? [JSON.stringify(updater)] : []), ...(dev ? [JSON.stringify(devConfig)] : [])];
  // Explicit bundle selections stay with Tauri (including the updater's app-only test).
  const installer = process.platform === 'darwin' && !extra.some((arg) => /^(-b|--bundles|--no-bundle)(=|$)/.test(arg));
  // A Windows .cmd shim strips JSON quotes. Run the CLI through Node without a shell.
  const cli = createRequire(import.meta.url).resolve('@tauri-apps/cli/tauri.js');
  execFileSync(process.execPath, [cli, 'build', ...configs.flatMap((c) => ['--config', c]), ...(debug ? ['--debug'] : []), ...(installer ? ['--bundles', 'app'] : []), ...extra], { cwd: desktop, stdio: 'inherit', env });
  if (installer) {
    const at = extra.findIndex((a) => a === '--target' || a === '-t');
    const target = at >= 0 ? extra[at + 1] : extra.find((a) => a.startsWith('--target='))?.slice(9);
    const bundle = path.join(root, 'target', target ?? '', debug ? 'debug' : 'release', 'bundle', 'macos');
    await buildDmg(path.join(bundle, dev ? 'Lanka Dev.app' : 'Lanka.app'), (target ?? hostTriple()).split('-')[0]!);
  }
} else if (command === 'test') {
  if (!flag('--no-bundle')) {
    run('pnpm', ['--filter', '@lanka/web', 'build'], root, { NODE_ENV: 'production' });
    run('cargo', ['build', '-p', 'lanka-engine']);
  }
  run('cargo', ['build', '-p', 'lanka-desktop', '--features', 'e2e']);
  run(path.join(root, 'node_modules/.bin/playwright'), ['test', '-c', 'e2e/desktop-rs/playwright.config.ts', ...rest]);
} else {
  console.error('node scripts/desktop-rs.ts build | stage | test');
  process.exit(1);
}
