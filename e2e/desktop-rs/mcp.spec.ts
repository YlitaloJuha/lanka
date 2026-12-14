// Connect's stdio command can discover tools while closed and use them once Lanka opens.

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { APP_EXE, ENGINE_EXE, fakeClaude, ownPage, quit, startApp, type AppRun } from './app.ts';

interface StdioEntry {
  type: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** A local client speaking JSON-RPC a line at a time. */
async function tools(entry: StdioEntry, reopen?: () => Promise<void>) {
  const child = spawn(entry.command, entry.args, { env: { ...process.env, LANKA_DESKTOP_ENGINE: ENGINE_EXE, ...entry.env }, stdio: ['pipe', 'pipe', 'ignore'] });
  const waiting = new Map<number, (m: { result?: unknown; error?: { message: string } }) => void>();
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d: string) => {
    buf += d;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const m = JSON.parse(buf.slice(0, i)) as { id: number; result?: unknown; error?: { message: string } };
      buf = buf.slice(i + 1);
      waiting.get(m.id)?.(m);
    }
  });
  let stopped = false;
  child.once('exit', (code) => {
    stopped = true;
    for (const answer of waiting.values()) answer({ error: { message: `Lanka --mcp stopped (${code})` } });
  });
  let id = 0;
  const ask = async <T>(method: string, params: object = {}): Promise<T> => {
    const m = await new Promise<{ result?: unknown; error?: { message: string } }>((resolve) => {
      if (stopped) return resolve({ error: { message: 'Lanka --mcp stopped' } });
      waiting.set(++id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
    if (m.error) throw new Error(m.error.message);
    return m.result as T;
  };
  try {
    await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: entry.args.at(-1), version: '1' } });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    const listed = (await ask<{ tools: { name: string }[] }>('tools/list')).tools.map((t) => t.name);
    const list = () => ask<{ isError?: boolean }>('tools/call', { name: 'list_projects', arguments: {} });
    if (reopen) {
      await expect(list()).rejects.toThrow('open the Lanka app');
      expect(backgroundApps()).toEqual([]);
      await reopen();
    }
    const projects = await list();
    const items = await ask<{ structuredContent?: { actor: string } }>('tools/call', { name: 'list_items', arguments: {} });
    return { listed, projects, actor: items.structuredContent?.actor };
  } finally {
    const gone = stopped ? Promise.resolve() : new Promise((r) => child.once('exit', r));
    child.stdin.end();
    await gone;
  }
}

/** Apps this checkout's build started with `--background` (Mac and Linux). */
const backgroundApps = () =>
  execFileSync('ps', ['-A', '-o', 'pid=,args='], { encoding: 'utf8' })
    .split('\n')
    .map((l) => /^\s*(\d+)\s+(.*)$/.exec(l))
    .filter((m) => !!m && m[2]!.startsWith(APP_EXE) && m[2]!.includes('--background'))
    .map((m) => Number(m![1]));

test('a bridge still running from before an update cannot launch the new app', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lanka-old-bridge-'));
  try {
    const env = { ...process.env, ...fakeClaude(dir), CODEX_HOME: path.join(dir, 'codex-home'), LANKA_DESKTOP_DATA: dir, LANKA_APP_EXE: APP_EXE };
    const result = spawnSync(APP_EXE, ['--background'], { env, timeout: 5000 });
    expect(result.status).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Connect serves tools across a manual restart without launching Lanka', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lanka-mcp-'));
  const env = { ...fakeClaude(dir), CODEX_HOME: path.join(dir, 'codex-home') };
  copyFileSync(path.join(dir, 'bin', 'claude'), path.join(dir, 'bin', 'codex'));
  let run: AppRun | undefined = await startApp(undefined, env);
  let data: string | undefined;
  try {
    const page = await ownPage(run);
    await page.firstStart();
    expect(await page.eval(async () => (await fetch('/api/claude/local/connect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status)).toBe(200);

    const plugin = path.join(run.data, 'data', 'claude-plugin', 'lanka');
    const entry = (JSON.parse(readFileSync(path.join(plugin, '.mcp.json'), 'utf8')) as { mcpServers: { lanka: StdioEntry } }).mcpServers.lanka;
    expect(entry).toEqual({ type: 'stdio', command: APP_EXE, args: ['--mcp', '--as', 'claude'], env: { LANKA_DESKTOP_DATA: run.data } });

    expect(await page.eval(async () => (await fetch('/api/ai/clis/codex/connect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status)).toBe(200);
    const codex = await tools({ ...entry, args: ['--mcp', '--as', 'codex'] });
    expect(codex.actor).toBe('Codex CLI on this computer');

    const live = await tools(entry);
    expect(live.actor).toBeUndefined();
    expect(live.listed).toContain('wait_for_requests');
    // 53 tools since the contracts went (2026-12-05: read_contract, list_contracts, propose_contract_change, import_contract)
    expect(live.listed).toEqual(expect.arrayContaining(['read_guide', 'read_canvas', 'add_note', 'set_item', 'list_milestones', 'reply_to_request', 'permission_prompt']));
    expect(live.listed.filter((t) => /contract/.test(t))).toEqual([]);
    expect(live.projects.isError).toBeFalsy();
    // The window's app is the one that answered: no second app started
    expect(backgroundApps()).toEqual([]);

    data = run.data;
    await quit(run, true);
    run = undefined;
    // Leave the marketplace version intact and simulate the files a previous app left behind.
    const skill = path.join(plugin, 'skills', 'canvases', 'SKILL.md');
    const currentGuide = readFileSync(skill, 'utf8');
    writeFileSync(skill, 'outdated');
    const config = path.join(env.CODEX_HOME, 'config.toml');
    const before = readFileSync(config, 'utf8');
    expect(before).toContain('"--as", "codex"');
    writeFileSync(config, before.replace(', "--as", "codex"', '') + '\n# custom configuration\n');
    const started = await tools(entry, async () => {
      run = await startApp(data, env);
      await ownPage(run);
    });
    await expect.poll(() => readFileSync(config, 'utf8')).toContain('"--as", "codex"');
    expect(readFileSync(config, 'utf8')).toContain('# custom configuration');
    await expect.poll(() => readFileSync(skill, 'utf8')).toEqual(currentGuide);
    const reconnected = await tools({ ...entry, args: ['--mcp', '--as', 'codex'] });
    expect(reconnected.actor).toBe(codex.actor);
    expect(started.listed).toEqual(live.listed);
    expect(started.projects.isError).toBeFalsy();
    expect(backgroundApps()).toEqual([]);
  } finally {
    if (run) await quit(run);
    for (const pid of backgroundApps()) process.kill(pid, 'SIGTERM');
    await expect.poll(backgroundApps, { timeout: 30_000 }).toEqual([]);
    if (data) rmSync(data, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});
