// Claude Code's commands (`Lanka --mcp`, `--hook <kind>`, `--ring`) start no app: the executable becomes the bundled engine
// before anything of the window's (exec), so there's no Dock icon (never a Foreground app on a Mac), no webview and no
// child of its own.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { APP_EXE, ENGINE_EXE, processTree, ROOT } from './app.ts';

/** macOS's kind of app for a process: Foreground has a Dock icon, UIElement none; undefined: not an app at all. */
function appType(pid: number) {
  const line = execFileSync('lsappinfo', ['list'], { encoding: 'utf8' })
    .split('\n')
    .find((l) => l.includes(`pid = ${pid} `));
  return line ? /type="(\w+)"/.exec(line)?.[1] : undefined;
}

const commandOf = (pid: number) => execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).trim();

for (const [name, args, script] of [
  ['--mcp', ['--mcp'], 'lanka-engine'],
  ['--hook', ['--hook', 'keyword', 'ROOT', 'DATA'], 'lanka-engine'],
  ['--ring', ['--ring', 'DATA'], 'lanka-engine'],
] as const) {
  test(`Lanka ${name} becomes the bundled engine: no app, no webview`, async () => {
    test.setTimeout(60_000);
    const dir = mkdtempSync(path.join(os.tmpdir(), 'lanka-quiet-'));
    const filled = args.map((a) => (a === 'ROOT' ? path.join(dir, 'root') : a === 'DATA' ? path.join(dir, 'plugin-data') : a));
    // stdin stays open: `--mcp` waits for a message, a hook for its input
    const child = spawn(APP_EXE, [`--lanka-data=${path.join(dir, 'app')}`, ...filled], { env: { ...process.env, LANKA_DESKTOP_ENGINE: ENGINE_EXE }, stdio: ['pipe', 'ignore', 'ignore'] });
    try {
      const kinds = new Set<string>();
      const children = new Set<string>();
      const until = Date.now() + 3000;
      // The exec itself is quick, but a cold debug binary on a busy machine can take seconds to start
      await expect.poll(() => commandOf(child.pid!), { timeout: 10_000 }).toContain(script);
      while (Date.now() < until && child.exitCode === null) {
        for (const p of processTree(child.pid!)) children.add(p.args);
        if (process.platform === 'darwin') kinds.add(appType(child.pid!) ?? 'none');
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(child.exitCode, 'still running while it waits').toBeNull();
      expect([...children]).toEqual([]);
      expect([...kinds]).not.toContain('Foreground');
      // Exec'd before any of AppKit: not even a UIElement
      if (process.platform === 'darwin') expect([...kinds]).toEqual(['none']);
    } finally {
      if (child.exitCode === null) {
        const gone = new Promise((r) => child.once('exit', r));
        child.kill();
        await gone;
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

// The built app (`pnpm desktop-rs:build`): a start is born with its bundle's kind, so `LSUIElement` keeps the Dock from
// flashing even before the app makes itself a regular one. `LANKA_DESKTOP_RS_APP` names another build; none built: skipped.
const BUILT = process.env.LANKA_DESKTOP_RS_APP ?? path.join(ROOT, 'target/release/bundle/macos/Lanka.app');

test('the built app runs Claude Code’s commands without ever being a Foreground app', async () => {
  test.skip(process.platform !== 'darwin' || !existsSync(BUILT), 'needs a built Mac app');
  test.setTimeout(60_000);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lanka-quiet-'));
  const listen = spawn('lsappinfo', ['listen', '+all', 'forever'], { stdio: ['ignore', 'pipe', 'ignore'] });
  let events = '';
  listen.stdout.setEncoding('utf8').on('data', (d: string) => (events += d));
  try {
    await new Promise((r) => setTimeout(r, 500));
    const pids: number[] = [];
    for (const args of [['--hook', 'keyword', path.join(dir, 'root'), path.join(dir, 'pd')], ['--mcp']]) {
      const child = spawn(path.join(BUILT, 'Contents/MacOS/Lanka'), [`--lanka-data=${path.join(dir, 'app')}`, ...args], { stdio: ['pipe', 'ignore', 'ignore'] });
      pids.push(child.pid!);
      // A hook answers its input; `--mcp` gets none, so it never looks for an engine (and never starts the app)
      if (args[0] === '--hook') child.stdin.end('{}\n');
      await new Promise((r) => setTimeout(r, 1500));
      if (child.exitCode === null) child.kill();
    }
    await new Promise((r) => setTimeout(r, 300));
    const births = events.split('\n').filter((l) => l.includes('kLSNotifyApplicationBirth') && pids.some((p) => new RegExp(`"pid"=${p}\\b`).test(l)));
    for (const b of births) expect(b).toContain('"ApplicationType"="UIElement"');
  } finally {
    listen.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
