// Starts the Tauri app (an `--features e2e` build) on a temp data folder with this checkout's engine (`cargo build -p lanka-engine`)
// and drives its window through the build's control port (apps/desktop-rs/src/e2e.rs):
// script in the page, the app's state and menus, links handed to it, Quit. In the page, `dom.ts` finds things as a person
// would: by role and name, label, placeholder or title.

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { DOM } from './dom.ts';

export const ROOT = path.resolve(import.meta.dirname, '../..');
/** The app's executable: `LANKA_DESKTOP_RS_EXE`, else this checkout's e2e build. */
export const APP_EXE = process.env.LANKA_DESKTOP_RS_EXE ?? path.join(ROOT, 'target', 'debug', process.platform === 'win32' ? 'lanka-desktop.exe' : 'lanka-desktop');
export const ENGINE_EXE = path.join(ROOT, 'target', 'debug', process.platform === 'win32' ? 'lanka-engine.exe' : 'lanka-engine');

// Keep test builds off the system Keychain.
process.env.LANKA_DESKTOP_VAULT = 'off';
// And run this checkout's engine, as do Claude Code's commands the tests run through the app's executable
process.env.LANKA_DESKTOP_ENGINE ||= ENGINE_EXE;

export interface AppRun {
  proc: ChildProcess;
  data: string;
  win: Win;
}

export interface AppState {
  url: string;
  title: string;
  visible: boolean;
  menu: Record<string, { id: string; label: string }[]>;
  opened: string[];
  downloads: { url: string; path: string; state: string }[];
  update: { phase: string; version?: string; url?: string };
  engine: number | null;
  pid: number;
}

/** One message to the app's control port, its answer back. */
async function ask(data: string, m: Record<string, unknown>): Promise<Record<string, unknown>> {
  const file = path.join(data, 'window', 'e2e.json');
  const { port, token } = JSON.parse(readFileSync(file, 'utf8')) as { port: number; token: string };
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(`${JSON.stringify({ token, ...m })}\n`));
    let buf = '';
    s.setEncoding('utf8');
    s.on('data', (d: string) => (buf += d));
    s.on('error', reject);
    s.on('end', () => {
      try {
        const answer = JSON.parse(buf) as Record<string, unknown>;
        if (typeof answer.error === 'string') reject(new Error(answer.error));
        else resolve(answer);
      } catch {
        reject(new Error(`No answer: ${buf}`));
      }
    });
  });
}

/** The app's window. */
export class Win {
  readonly data: string;
  constructor(data: string) {
    this.data = data;
  }

  /** `fn` runs in the page with `dom.ts`'s helpers as `d`; its (awaited) value comes back as JSON (an element: true). */
  async eval<T, A = undefined>(fn: (d: typeof DOM, arg: A) => T | Promise<T>, arg?: A): Promise<T> {
    // Only the test functions are code. Carry JSON as base64 so no argument can introduce script syntax.
    const data = Buffer.from(JSON.stringify(arg ?? null)).toString('base64');
    const js = `((${installDom})(), (async () => {
      const bytes = Uint8Array.from(atob("${data}"), c => c.charCodeAt(0));
      return (${fn.toString()})(window.__lkDom, JSON.parse(new TextDecoder().decode(bytes)));
    })())`;
    if (process.env.E2E_DEBUG) console.log(new Date().toISOString().slice(14, 23), 'eval', fn.toString().slice(0, 60));
    // A script that leads to another page has no answer: done
    const answer = await ask(this.data, { op: 'eval', js }).catch((e: Error) => {
      if (e.message === 'the page changed') return { value: undefined };
      throw e;
    });
    if ('error' in answer && typeof answer.error === 'string') throw new Error(answer.error);
    return answer.value as T;
  }

  state = () => ask(this.data, { op: 'state' }) as unknown as Promise<AppState>;
  url = async () => (await this.state()).url;
  menu = (id: string) => ask(this.data, { op: 'menu', id });
  openUrl = (url: string) => ask(this.data, { op: 'open-url', url });

  /** Until `fn` in the page is truthy; its value. */
  async until<T, A = undefined>(fn: (d: typeof DOM, arg: A) => T | Promise<T>, arg?: A, ms = 20_000): Promise<T> {
    const end = Date.now() + ms;
    let last: unknown;
    for (;;) {
      try {
        const v = await this.eval(fn, arg);
        if (v) return v;
        last = v;
      } catch (e) {
        last = e;
      }
      if (Date.now() > end) throw new Error(`Never true: ${fn.toString().slice(0, 200)} (last: ${last instanceof Error ? last.message : JSON.stringify(last)})`);
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  async waitForUrl(match: RegExp | string, ms = 20_000) {
    await expect.poll(() => this.url(), { timeout: ms }).toMatch(match);
  }

  /** The page's first start: a name, then Lanka. */
  async firstStart(name = 'Maya Test') {
    await this.until((d) => d.byPlaceholder('Your name'));
    await this.eval((d, n) => d.fill(d.byPlaceholder('Your name')!, n), name);
    await this.eval((d) => d.click(d.byRole('button', 'Trackpad')!));
    await this.eval((d) => d.click(d.byRole('button', /^Start$/)!));
    await this.until((d) => {
      const skip = d.byRole('button', /^Start without an agent$/);
      if (skip) d.click(skip);
      return skip || d.byRole('button', /^Profile$/);
    });
    await this.signedIn(name);
  }

  signedIn = (name = 'Maya Test') => this.until((d, n) => d.byRole('button', /^Profile$/)?.getAttribute('aria-description') === n, name, 30_000);

  /** The New canvas prompt after a first start: Blank is focused; Enter makes it. */
  async newBlankCanvas() {
    await this.until((d) => d.byRole('dialog', 'New canvas') && document.activeElement === d.byRole('radio', /^Blank/, d.byRole('dialog', 'New canvas')!));
    await this.eval((d) => d.press('Enter'));
    await this.waitForUrl(/\/c\//);
  }
}

const installDom = `() => { if (!window.__lkDom) window.__lkDom = (${DOM.source})(); }`;

/** Apps a test started: one it left running (it failed first) is stopped after it. */
const started = new Set<ChildProcess>();
test.afterEach(async () => {
  for (const p of started) {
    if (p.exitCode === null && p.signalCode === null) {
      const gone = new Promise((r) => p.once('exit', r));
      p.kill();
      await gone;
    }
  }
  started.clear();
});

export async function startApp(data = mkdtempSync(path.join(os.tmpdir(), 'lanka-app-')), env: Record<string, string> = {}, args: string[] = []): Promise<AppRun> {
  if (!existsSync(APP_EXE)) throw new Error(`No app at ${APP_EXE}: cargo build -p lanka-desktop --features e2e`);
  rmSync(path.join(data, 'window', 'e2e.json'), { force: true });
  const providers = { CLAUDE_CONFIG_DIR: path.join(data, 'claude-home'), CODEX_HOME: path.join(data, 'codex-home') };
  const proc = spawn(APP_EXE, args, { env: { ...process.env, ...providers, LANKA_DESKTOP_DATA: data, LANKA_DESKTOP_ENGINE: ENGINE_EXE, ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
  started.add(proc);
  let stderr = '';
  proc.stderr!.setEncoding('utf8').on('data', (d: string) => (stderr = (stderr + d).slice(-4000)));
  const win = new Win(data);
  await expect.poll(() => existsSync(path.join(data, 'window', 'e2e.json')) || proc.exitCode !== null, { timeout: 30_000 }).toBe(true);
  if (proc.exitCode !== null) throw new Error(`The app stopped (${proc.exitCode}): ${stderr}`);
  return { proc, data, win };
}

/** The window's page once it's the engine's: your Lanka on loopback. */
export async function ownPage(run: AppRun): Promise<Win> {
  await run.win.waitForUrl(/^http:\/\/127\.0\.0\.1:\d+\//, 60_000);
  await run.win.until(() => document.readyState === 'complete' && !!document.body.innerText.trim());
  return run.win;
}

/** Quit, as the tray's Quit does, and waits until it has. */
export async function quit(run: AppRun, keep = false) {
  const gone = run.proc.exitCode !== null ? Promise.resolve() : new Promise<void>((r) => run.proc.once('exit', () => r()));
  await ask(run.data, { op: 'quit' }).catch(() => {});
  await gone;
  if (!keep) rmSync(run.data, { recursive: true, force: true });
}

/** Every process under `pid`, with its command line (Mac and Linux). */
export function processTree(pid: number): { pid: number; args: string }[] {
  const all = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,args='], { encoding: 'utf8' })
    .split('\n')
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter((m) => !!m)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), args: m[3]! }));
  const out: { pid: number; args: string }[] = [];
  const walk = (parent: number) => {
    for (const p of all.filter((c) => c.ppid === parent)) {
      out.push({ pid: p.pid, args: p.args });
      walk(p.pid);
    }
  };
  walk(pid);
  return out;
}

export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A `claude` that only notes what it was asked, on a PATH of its own, with a temp home and settings. */
export function fakeClaude(dir: string) {
  const bin = path.join(dir, 'bin');
  // WebKit keeps the window's storage under HOME: it has to exist
  execFileSync('mkdir', ['-p', bin, path.join(dir, 'home')]);
  const installed = path.join(dir, 'installed');
  const script = `#!/bin/sh\ncase "$*" in\n  "plugin list") [ -f "${installed}" ] && echo "lanka@lanka" ;;\n  "plugin install"*) touch "${installed}" ;;\n  "plugin configure"*) cat >/dev/null ;;\nesac\nexit 0\n`;
  execFileSync('sh', ['-c', `cat > "$1" && chmod 755 "$1"`, 'sh', path.join(bin, 'claude')], { input: script });
  return { HOME: path.join(dir, 'home'), CLAUDE_CONFIG_DIR: path.join(dir, 'claude-home'), PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` };
}
