// The browser tests' servers on fresh temp data folders, removed again on exit (ports in e2e/ports.ts):
// - a host (apps/host-rs) with two teams (Ann in Team A, Bea in both) and accounts for Ann and Bea, and Bea's line to it, cut and mended through its switch, which also
//   hands out a recovery link and password for either (`/link/<who>`: how setup.ts adds their engines' keys);
// - one engine per person (apps/engine-rs, native mode; its key as the `lanka-engine` cookie): every spec runs on them, two people on one canvas through the host;
// - a fake GitHub API for the Git board's repositories, and a fake GitLab (acme/widget) for the host specs;
// - a health address on E2E_PORT that answers once everything is up (Playwright waits for it).

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ANN, BEA, TEAMS } from './accounts.ts';
import { ENGINE_BIN, HOST_BIN } from './binaries.ts';
import { ENGINE_KEY, PORTS, type Who } from './ports.ts';
import { callAdmin } from './support/host-admin.ts';

// scripts/e2e.ts builds once for all its shards (E2E_PREBUILT)
if (!process.env.E2E_PREBUILT) execFileSync('cargo', ['build', '-p', 'lanka-engine', '-p', 'lanka-host'], { cwd: path.join(import.meta.dirname, '..'), stdio: 'inherit' });

const dir = mkdtempSync(path.join(os.tmpdir(), 'lanka-e2e-'));
const children: ChildProcess[] = [];
process.on('exit', () => {
  for (const c of children) c.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true });
});

const { startFakeGitHub } = await import('./support/fake-github.ts');
const github = await startFakeGitHub(PORTS.github);
const { startFakeGitLab } = await import('./support/fake-gitlab.ts');
const gitlab = await startFakeGitLab(PORTS.gitlab);
process.on('exit', () => gitlab.server.close());

// E2E_WEB_DIST: a web build of the run's own (runs side by side, each with its build)
const dataEnv = (folder: string) => {
  mkdirSync(folder, { recursive: true });
  return { LANKA_DB: path.join(folder, 'journal.sqlite'), LANKA_LIBRARY: path.join(folder, 'library'), LANKA_DATA_DIR: folder, LANKA_GITHUB_API: github.url, LANKA_GIT_LOOPBACK: '1', ...(process.env.E2E_WEB_DIST ? { LANKA_WEB_DIST: path.resolve(process.env.E2E_WEB_DIST) } : {}) };
};

// The host (apps/host-rs, built first), set up over its admin socket
const hostData = path.join(dir, 'host');
const host = await startHost();

async function startHost() {
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('LANKA_')));
  const child = spawn(HOST_BIN, [], {
    env: { ...own, LANKA_HOST_DATA: hostData, LANKA_HOST_PORT: String(PORTS.host), LANKA_HOST_DEBOUNCE_MS: '50', LANKA_HOST_BACKUP_HOUR: 'off' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  children.push(child);
  await new Promise<void>((resolve, reject) => {
    child.stdout!.on('data', (d: Buffer) => (d.toString().includes('listening on') ? resolve() : undefined));
    child.once('exit', (code) => reject(new Error(`The host stopped (${code})`)));
  });
  const admin = (op: string, args: Record<string, unknown> = {}) => callAdmin(hostData, op, args);
  for (const [id, name] of Object.entries(TEAMS)) await admin('teams.create', { id, name });
  const ids: Record<string, string> = { ann: (await admin('people.add', { name: ANN.name })).id, bea: (await admin('people.add', { name: BEA.name })).id };
  await admin('teams.add', { team: 'team-a', person: ids.ann, admin: true });
  await admin('teams.add', { team: 'team-a', person: ids.bea });
  await admin('teams.add', { team: 'team-b', person: ids.bea, admin: true });
  // The host stores its docs as it stops
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  return {
    recovery: async (who: string) => {
      const made = await admin('people.recover', { person: ids[who] });
      return { token: decodeURIComponent(String(made.link).split('/join/')[1] ?? ''), password: made.password as string };
    },
  };
}

const { cutProxy } = await import('./support/proxy.ts');
const line = await cutProxy(`http://127.0.0.1:${PORTS.host}`, PORTS.line);
createServer((req, res) => {
  const who = /^\/link\/(ann|bea)$/.exec(req.url ?? '')?.[1];
  if (who) {
    void host.recovery(who).then((made) => res.end(JSON.stringify(made)));
    return;
  }
  if (req.url === '/cut') line.cut();
  else if (req.url === '/mend') line.mend();
  res.end('ok');
}).listen(PORTS.lineSwitch, '127.0.0.1');

/** Stand-ins `claude` and `codex` that do nothing: the engines find the CLIs on any machine and never run the real ones; their home and config folders are temp too. */
function stubClaude(): Record<string, string> {
  const bin = path.join(dir, 'claude-bin');
  mkdirSync(bin, { recursive: true });
  for (const name of ['claude', 'codex']) {
    writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 0\n');
    chmodSync(path.join(bin, name), 0o755);
  }
  return {
    PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
    CLAUDE_CONFIG_DIR: path.join(dir, 'claude-home'),
    CODEX_HOME: path.join(dir, 'codex-home'),
    HOME: path.join(dir, 'home'),
    USERPROFILE: path.join(dir, 'home'),
    // A session "in a terminal" is a line in this file, never a window
    LANKA_TEST_TERMINAL: path.join(dir, 'terminal.log'),
  };
}
const CLAUDE_ENV = stubClaude();

/** Starts a person's engine as the desktop app does (its own process, settings in the environment) and waits for ready. */
function startEngine(who: Who): Promise<void> {
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('LANKA_')));
  const env = { ...own, ...dataEnv(path.join(dir, who)), LANKA_PORT: String(PORTS[who]), LANKA_HOST_BIND: '127.0.0.1', LANKA_ENGINE_KEY: ENGINE_KEY, ...CLAUDE_ENV };
  const stdio: ['ignore', 'ignore', 'inherit', 'ipc'] = ['ignore', 'ignore', 'inherit', 'ipc'];
  const child = spawn(ENGINE_BIN, [], { env: env, stdio });
  children.push(child);
  return new Promise((resolve, reject) => {
    child.on('message', (m: { t?: string; text?: string }) => (m.t === 'ready' ? resolve() : m.t === 'error' ? reject(new Error(`${who}'s engine: ${m.text}`)) : undefined));
    child.once('exit', (code) => reject(new Error(`${who}'s engine stopped (${code})`)));
  });
}

await Promise.all([startEngine('ann'), startEngine('bea')]);

// Everything is up: Playwright waits for this
createServer((_req, res) => res.end('ok')).listen(PORTS.ready, '127.0.0.1');
