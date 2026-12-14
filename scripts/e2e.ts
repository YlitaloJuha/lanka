// The browser tests, sharded: builds once, then runs the suite in N shards side by side (each its own ports, output and
// report file), and merges the reports. `E2E_SHARDS` sets N (default: cores / 2.5, 1 to 6); `E2E_PORT_BASE` the first port
// (default 3210; a shard takes 10 more, and uses the ports `e2e/ports.ts` lists). Extra args go to every shard.

import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const env = { ...process.env };
const run = (cmd: string, a: string[]) => execFileSync(cmd, a, { cwd: root, stdio: 'inherit', env });

const files = args.filter((a) => a.startsWith('e2e/') || /\.spec\.ts(:\d+)?$/.test(a)).length;
let shards = Number(env.E2E_SHARDS) || Math.min(6, Math.max(1, Math.round(os.availableParallelism() / 2.5)));
if (files && !env.E2E_SHARDS) shards = Math.min(shards, files);
if (args.includes('--list')) shards = 1;

if (!env.E2E_SKIP_BUILD) run('pnpm', ['build']);
run('cargo', ['build', '-p', 'lanka-engine', '-p', 'lanka-host']);

const work = mkdtempSync(path.join(os.tmpdir(), 'lanka-e2e-run-'));
const base = Number(env.E2E_PORT_BASE) || 3210;
const stats = Array.from({ length: shards }, () => ({ passed: 0, failed: 0, skipped: 0, done: false }));
const failures: string[] = [];
const started = Date.now();
const blobs = path.join(work, 'blobs');

const status = () => stats.map((s, i) => `#${i + 1} ${s.passed}${s.failed ? ` +${s.failed} failed` : ''}${s.done ? ' done' : ''}`).join(' | ');
const ticker = setInterval(() => console.log(`[${Math.round((Date.now() - started) / 1000)}s] ${status()}`), 20_000);

const runShard = (i: number) =>
  new Promise<number>((resolve) => {
    const port = base + i * 10;
    const stat = stats[i]!;
    const a = ['exec', 'playwright', 'test', `--shard=${i + 1}/${shards}`, `--output=${path.join(work, `out-${i}`)}`, '--pass-with-no-tests', '--reporter=blob,./e2e/support/shard-reporter.ts', ...args];
    const child = spawn('pnpm', a, {
      cwd: root,
      env: { ...env, E2E_PORT: String(port), E2E_GITHUB_PORT: String(port - 1), E2E_PREBUILT: '1', PLAYWRIGHT_BLOB_OUTPUT_FILE: path.join(blobs, `shard-${i}.zip`) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const onLine = (line: string) => {
      const m = /^@@ (\d+) (\d+) (\d+)$/.exec(line);
      if (m) Object.assign(stat, { passed: Number(m[1]), failed: Number(m[2]), skipped: Number(m[3]) });
      else if (line.startsWith('!! ')) {
        failures.push(line.slice(3));
        console.log(`[#${i + 1}] FAILED ${line.slice(3)}`);
      } else if (/rror|EADDRINUSE/.test(line)) console.log(`[#${i + 1}] ${line}`);
    };
    let buf = '';
    const feed = (d: Buffer) => {
      buf += d.toString();
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      lines.forEach(onLine);
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('close', (code) => {
      stat.done = true;
      resolve(code ?? 1);
    });
  });

const cleanup = () => rmSync(work, { recursive: true, force: true });
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => (cleanup(), process.exit(130)));

console.log(`e2e: ${shards} shard${shards === 1 ? '' : 's'}, ports from ${base}`);
const codes = await Promise.all(stats.map((_, i) => runShard(i)));
clearInterval(ticker);

let mergeFailed = false;
try {
  execFileSync('pnpm', ['exec', 'playwright', 'merge-reports', '--reporter=list', blobs], { cwd: root, stdio: 'inherit', env });
} catch {
  mergeFailed = true;
}
try {
  type Spec = { title: string; file: string; tests: { results: { duration: number }[] }[] };
  type Suite = { specs?: Spec[]; suites?: Suite[] };
  const jsonFile = path.join(work, 'report.json');
  execFileSync('pnpm', ['exec', 'playwright', 'merge-reports', '--reporter=json', blobs], { cwd: root, env: { ...env, PLAYWRIGHT_JSON_OUTPUT_NAME: jsonFile }, stdio: 'ignore' });
  const timed: [number, string][] = [];
  const walk = (s: Suite) => {
    for (const sp of s.specs ?? []) timed.push([Math.max(...sp.tests.flatMap((t) => t.results.map((r) => r.duration))), `${sp.file}: ${sp.title}`]);
    (s.suites ?? []).forEach(walk);
  };
  (JSON.parse(readFileSync(jsonFile, 'utf8')) as Suite).suites?.forEach(walk);
  console.log('\nslowest tests:');
  for (const [ms, title] of timed.sort((a, b) => b[0] - a[0]).slice(0, 15)) console.log(`${(ms / 1000).toFixed(1).padStart(6)}s  ${title}`);
} catch (e) {
  console.log(`slowest list failed: ${e}`);
}
cleanup();
const passed = stats.reduce((n, s) => n + s.passed, 0);
console.log(`e2e: ${passed} passed, ${failures.length} failed in ${Math.round((Date.now() - started) / 1000)}s on ${shards} shard${shards === 1 ? '' : 's'}`);
process.exit(codes.some((c) => c !== 0) || mergeFailed || failures.length ? 1 : 0);
