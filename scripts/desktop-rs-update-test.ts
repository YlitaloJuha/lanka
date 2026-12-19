// An older Tauri Lanka updates itself (macOS): builds the app twice (0.0.1 and 0.0.2) with a throwaway updater key (the
// owner's real one is release.yml's secret), serves 0.0.2's signed archive and latest.json from a temp folder over HTTP,
// starts 0.0.1 on it (`LANKA_UPDATE_FEED`), waits for the download, quits it (`Lanka --quit`; a waiting update goes in on
// the way out), and checks the app on disk became 0.0.2 and starts. `--no-bundle`: the engine and resources staged in apps/desktop-rs
// as it is. `--keep`: leave the temp folder.

import { execFileSync, spawn } from 'node:child_process';
import { cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';

if (process.platform !== 'darwin') {
  console.log('Mac only: a Windows update needs a real Windows machine (NSIS).');
  process.exit(0);
}

const root = path.resolve(import.meta.dirname, '..');
const desktop = path.join(root, 'apps/desktop-rs');
// The real path: the updater won't replace an app it runs through a symlink (a Mac's /var is one)
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'lanka-rs-update-')));
const OLD = '0.0.1';
const NEW = '0.0.2';
const PASSWORD = 'throwaway';
const cargoPath = [path.join(os.homedir(), '.cargo', 'bin'), process.env.PATH].join(path.delimiter);
const run = (cmd: string, args: string[], cwd = root, env: NodeJS.ProcessEnv = {}) => execFileSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', env: { ...process.env, PATH: cargoPath, ...env } });
const step = (s: string) => console.log(`\n▸ ${s}`);
const tauri = path.join(root, 'node_modules/.bin/tauri');

/** A minisign key pair of its own. */
function makeKey() {
  const key = path.join(tmp, 'updater.key');
  run(tauri, ['signer', 'generate', '--ci', '--force', '--password', PASSWORD, '--write-keys', key]);
  return { key: readFileSync(key, 'utf8'), pubkey: readFileSync(`${key}.pub`, 'utf8').trim() };
}

/** Lanka.app at `version`, with the test key built in, and its signed update archive. */
function buildApp(version: string, keys: { key: string; pubkey: string }) {
  const config = JSON.stringify({ version, bundle: { createUpdaterArtifacts: true }, plugins: { updater: { pubkey: keys.pubkey, endpoints: [] } } });
  run(tauri, ['build', '--bundles', 'app', '--config', 'tauri.bundle.conf.json', '--config', config], desktop, {
    TAURI_SIGNING_PRIVATE_KEY: keys.key,
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: PASSWORD,
    LANKA_UPDATER_PUBKEY: keys.pubkey,
  });
  const built = path.join(root, 'target/release/bundle/macos');
  const out = path.join(tmp, `build-${version}`);
  mkdirSync(out);
  for (const f of ['Lanka.app', 'Lanka.app.tar.gz', 'Lanka.app.tar.gz.sig']) cpSync(path.join(built, f), path.join(out, f), { recursive: true, verbatimSymlinks: true });
  return out;
}

const plistVersion = (app: string) => run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', path.join(app, 'Contents/Info.plist')]).trim();

/** What a release publishes for Tauri's updater: the archive and latest.json naming it with its signature. */
function writeFeed(build: string, feed: string, url: string) {
  mkdirSync(feed);
  cpSync(path.join(build, 'Lanka.app.tar.gz'), path.join(feed, 'Lanka.app.tar.gz'));
  const platform = { signature: readFileSync(path.join(build, 'Lanka.app.tar.gz.sig'), 'utf8'), url: `${url}Lanka.app.tar.gz` };
  writeFileSync(path.join(feed, 'latest.json'), JSON.stringify({ version: NEW, pub_date: new Date().toISOString(), platforms: { [`darwin-${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}`]: platform } }));
}

function serve(dir: string): Promise<{ url: string; close(): void; asked: string[] }> {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname.slice(1));
    asked.push(name);
    const file = path.join(dir, path.basename(name));
    if (!name || !existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-length': statSync(file).size });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`, close: () => server.close(), asked })));
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Require a new engine session and a working workspace, even when engine.json survived Quit. */
async function workspace(data: string, child: ReturnType<typeof spawn>, previousKey?: string) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
    try {
      const { port, key } = JSON.parse(readFileSync(path.join(data, 'engine.json'), 'utf8'));
      if (typeof key === 'string' && key.length >= 16 && key !== previousKey && Number.isInteger(port) && port > 0 && port <= 65535) {
        const request = (body?: object) => fetch(`http://127.0.0.1:${port}/api/canvases`, {
          method: body ? 'POST' : 'GET', headers: { cookie: `lanka-engine=${key}`, 'content-type': 'application/json' },
          body: body && JSON.stringify(body), signal: AbortSignal.timeout(2000), redirect: 'error',
        });
        const response = await request();
        if (response.ok) {
          const { canvases } = await response.json() as { canvases: { id: string; title: string }[] };
          if (Array.isArray(canvases)) return { key, request, canvases };
        }
      }
    } catch (error) {
      if (!(error instanceof Error)) throw error;
    }
    await wait(200);
  }
  throw new Error('No fresh engine served the workspace after launch');
}

async function main() {
  if (!process.argv.includes('--no-bundle')) {
    step('Staging the engine and its resources');
    run('node', ['scripts/desktop-rs.ts', 'stage']);
  }
  step('A throwaway updater key');
  const keys = makeKey();
  step(`Building ${OLD} and ${NEW}`);
  const oldBuild = buildApp(OLD, keys);
  const newBuild = buildApp(NEW, keys);
  run('cargo', ['run', '--locked', '-p', 'lanka-releases', '--example', 'verify_update', '--', path.join(newBuild, 'Lanka.app.tar.gz')], root, { LANKA_UPDATER_PUBKEY: keys.pubkey });
  const installed = path.join(tmp, 'Applications', 'Lanka.app');
  mkdirSync(path.dirname(installed));
  cpSync(path.join(oldBuild, 'Lanka.app'), installed, { recursive: true, verbatimSymlinks: true });
  if (plistVersion(installed) !== OLD) throw new Error(`Expected ${OLD} installed, found ${plistVersion(installed)}`);

  const feed = path.join(tmp, 'feed');
  const server = await serve(feed);
  writeFeed(newBuild, feed, server.url);
  const env = { ...process.env, LANKA_UPDATE_FEED: server.url, LANKA_DESKTOP_DATA: path.join(tmp, 'data'), LANKA_DESKTOP_VAULT: 'off', LANKA_DESKTOP_ENGINE: '' };
  const exe = path.join(installed, 'Contents/MacOS/Lanka');
  step(`Starting ${OLD} on the feed at ${server.url}`);
  const child = spawn(exe, ['--background'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d: Buffer) => (out += d.toString()));
  child.stderr.on('data', (d: Buffer) => (out += d.toString()));
  const exited = new Promise<void>((r) => child.on('exit', () => r()));
  try {
    const before = await workspace(env.LANKA_DESKTOP_DATA, child);
    const title = 'Update rehearsal';
    const created = await before.request({ title });
    if (created.status !== 201) throw new Error(`Seed canvas failed (${created.status})`);
    const { id } = await created.json() as { id: string };
    if (!id) throw new Error('No seed canvas ID');
    for (let t = 0; !out.includes(`update: ready ${NEW}`); t++) {
      if (t > 240) throw new Error(`No update after 4 minutes. The app said:\n${out}`);
      if (child.exitCode !== null) throw new Error(`The app stopped. It said:\n${out}`);
      await wait(1000);
    }
    step('Quitting: the update goes in on the way out');
    run(exe, ['--quit'], root, env);
    await Promise.race([exited, wait(60_000)]);
    if (child.exitCode === null && child.signalCode === null) throw new Error(`The app did not quit. It said:\n${out}`);
    console.log(out.split('\n').filter((l) => l.startsWith('update:')).join('\n'));
    if (plistVersion(installed) !== NEW) throw new Error(`Still ${plistVersion(installed)} after quitting. The feed served: ${server.asked.join(', ')}. The app said:\n${out}`);
    step(`Starting ${NEW}`);
    const again = spawn(exe, ['--background'], { env, stdio: 'ignore' });
    try {
      const after = await workspace(env.LANKA_DESKTOP_DATA, again, before.key);
      if (!after.canvases.some((c) => c.id === id && c.title === title)) throw new Error('Updated workspace lost the seed canvas');
      step('Fresh engine returned the original canvas');
      run(exe, ['--quit'], root, env);
    } finally {
      await Promise.race([new Promise((r) => again.once('exit', r)), wait(30_000)]);
      if (again.exitCode === null && again.signalCode === null) again.kill('SIGKILL');
    }
    if (again.exitCode !== 0) throw new Error('Updated app failed to exit cleanly');
    console.log(`\n✓ ${OLD} updated itself to ${plistVersion(installed)} from the test feed, and starts`);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    server.close();
  }
}

try {
  await main();
} catch (e) {
  console.error(`\n✗ ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  if (!process.argv.includes('--keep')) rmSync(tmp, { recursive: true, force: true });
  else console.log(`Kept ${tmp}`);
}
