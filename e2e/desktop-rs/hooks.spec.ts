// `Lanka --hook <kind>` and `Lanka --ring` in the Tauri app: the plugin Connect writes starts the app's executable, which
// runs the bundled lanka-engine. Each hook runs from hooks.json exactly as Claude Code runs it (exec
// form, no shell), the monitor's and the skill's lines through `sh -c`; the ring wakes on a new ask. Prints how fast a hook starts.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { APP_EXE, fakeClaude, ownPage, quit, ROOT, startApp, type AppRun } from './app.ts';

interface Hook {
  command: string;
  args: string[];
}

/** Claude Code's substitution of the plugin's variables. */
const vars = (s: string, root: string, data: string) => s.replaceAll('${CLAUDE_PLUGIN_ROOT}', root).replaceAll('${CLAUDE_PLUGIN_DATA}', data);

/** One hook, as Claude Code runs an exec-form hook: the command with its arguments, the input on stdin. */
function runHook(h: Hook, root: string, data: string, input: object) {
  const started = performance.now();
  const r = spawnSync(h.command, h.args.map((a) => vars(a, root, data)), { input: JSON.stringify(input), encoding: 'utf8', timeout: 30_000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, ms: performance.now() - started };
}

test('the plugin’s hooks and ring run as the app’s own commands', async () => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lanka-hooks-'));
  let run: AppRun | undefined = await startApp(undefined, fakeClaude(dir));
  const pluginData = path.join(dir, 'plugin-data');
  let ring: ReturnType<typeof spawn> | undefined;
  try {
    const page = await ownPage(run);
    await page.firstStart();
    expect(await page.eval(async () => (await fetch('/api/claude/local/connect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status)).toBe(200);

    const root = path.join(run.data, 'data', 'claude-plugin', 'lanka');
    expect(existsSync(path.join(root, 'scripts'))).toBe(false);
    const { hooks } = JSON.parse(readFileSync(path.join(root, 'hooks', 'hooks.json'), 'utf8')) as { hooks: Record<string, { hooks: Hook[] }[]> };
    const hook = (event: string, i = 0) => hooks[event]![i]!.hooks[0]!;
    expect(hook('Stop').command).toBe(APP_EXE);

    // The keyword hook: Lanka's context once a session; time a few starts
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const said = runHook(hook('UserPromptSubmit'), root, pluginData, { session_id: `s-${i}`, prompt: 'lanka listen' });
      expect(said.code, said.stderr).toBe(0);
      expect(said.stdout).toContain('The person asked to listen for Lanka');
      times.push(said.ms);
    }
    times.sort((a, b) => a - b);
    console.log(`Lanka --hook keyword started and answered in ${Math.round(times[2]!)} ms (median of 5; ${times.map(Math.round).join(', ')})`);

    // A session that used Lanka's tools and picked up its requests: a terminal question is refused
    const base = { session_id: 'abc-123', cwd: dir };
    expect(runHook(hook('PostToolUse'), root, pluginData, { ...base, tool_name: 'mcp__plugin_lanka_lanka__wait_for_requests' }).code).toBe(0);
    const asked = runHook(hook('PreToolUse'), root, pluginData, { ...base, tool_name: 'AskUserQuestion', tool_input: {} });
    expect(asked.code).toBe(2);
    expect(asked.stderr).toContain('reply_to_request');
    // The engine hears the raise, as the local agent
    expect(runHook(hook('Notification'), root, pluginData, { ...base, notification_type: 'permission_prompt', title: 'Permission needed', message: 'Use Bash?' }).code).toBe(0);
    const raised = async () => page.eval(async () => ((await (await fetch('/api/tokens')).json()) as { tokens: { local?: boolean; attention?: { kind: string } }[] }).tokens.find((t) => t.local)?.attention?.kind);
    await expect.poll(raised).toBe('permission_prompt');
    expect(runHook(hook('Stop'), root, pluginData, base).code).toBe(0);
    await expect.poll(raised).toBeNull();

    // The ring: a key from the engine, saved by the skill's line, then the monitor's line wakes on a new ask
    const skill = readFileSync(path.join(root, 'skills', 'listen', 'SKILL.md'), 'utf8');
    const save = /`([^`]+ --ring save [^`]+) <key>`/.exec(skill)![1]!;
    const [monitor] = JSON.parse(readFileSync(path.join(root, 'monitors', 'monitors.json'), 'utf8')) as { command: string }[];
    const tokenId = await page.eval(async () => ((await (await fetch('/api/tokens')).json()) as { tokens: { id: string; local?: boolean }[] }).tokens.find((t) => t.local)!.id);
    const key = await page.eval(async () => {
      // The local agent's own call, as `Lanka --hook` makes it: the window's key cookie and the header
      const res = await fetch('/api/v1/ring', { method: 'POST', headers: { 'x-lanka-agent': 'local' } });
      return ((await res.json()) as { key: string }).key;
    });
    ring = spawn('sh', ['-c', `exec ${vars(monitor!.command, root, pluginData)} saved`], { stdio: ['ignore', 'pipe', 'pipe'] });
    let lines = '';
    ring.stdout!.on('data', (d: Buffer) => (lines += d.toString()));
    const saved = spawnSync('sh', ['-c', `${vars(save, root, pluginData)} ${key}`], { encoding: 'utf8' });
    expect(saved.status, saved.stderr).toBe(0);
    await expect.poll(() => readFileSync(path.join(pluginData, 'ring.taken'), 'utf8').trim(), { timeout: 15_000 }).toBe(key);
    await page.eval(async (_, tokenId) => {
      const json = { 'content-type': 'application/json' };
      const canvas = (await (await fetch('/api/canvases', { method: 'POST', headers: json, body: JSON.stringify({ title: 'Plans' }) })).json()) as { id: string };
      await fetch(`/api/canvases/${canvas.id}/comments`, { method: 'POST', headers: json, body: JSON.stringify({ text: 'Sum the budget', ask: { tokenId } }) });
    }, tokenId);
    await expect.poll(() => lines, { timeout: 30_000 }).toContain('Lanka: 1 ask waits for you.');
  } finally {
    ring?.kill();
    if (run) await quit(run);
    run = undefined;
    rmSync(dir, { recursive: true, force: true });
  }
});

// The built app, when there is one (`pnpm desktop-rs:build`) from this engine: its executable finds the bundled
// lanka-engine.
const BUILT = process.env.LANKA_DESKTOP_RS_APP ?? path.join(ROOT, 'target/release/bundle/macos/Lanka.app');
const builtCli = path.join(BUILT, 'Contents/MacOS/lanka-engine');
const built = process.platform === 'darwin' && existsSync(builtCli);

test('the built app runs `--hook` and `--ring save` from its bundle', async () => {
  test.skip(!built, 'No app built from this engine');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lanka-built-'));
  try {
    mkdirSync(path.join(dir, 'hooks'));
    writeFileSync(path.join(dir, 'hooks', 'keyword-context.txt'), 'CONTEXT\n');
    writeFileSync(path.join(dir, 'hooks', 'keyword-listen.txt'), 'LISTEN\n');
    const exe = path.join(BUILT, 'Contents/MacOS/Lanka');
    // Its own engine, not this checkout's
    const env = { ...process.env, LANKA_DESKTOP_ENGINE: '' };
    const started = performance.now();
    const said = spawnSync(exe, [`--lanka-data=${path.join(dir, 'app')}`, '--hook', 'keyword', dir, path.join(dir, 'data')], { input: JSON.stringify({ session_id: 's', prompt: 'lanka listen' }), encoding: 'utf8', timeout: 30_000, env });
    expect(said.status, said.stderr).toBe(0);
    expect(said.stdout).toBe('CONTEXT\n\nLISTEN\n');
    console.log(`Built Lanka --hook keyword answered in ${Math.round(performance.now() - started)} ms`);
    const saved = spawnSync(exe, ['--ring', 'save', path.join(dir, 'data'), 'abc_DEF-1'], { encoding: 'utf8', timeout: 30_000, env });
    expect(saved.stdout).toContain('no ring monitor took the key');
    expect(readFileSync(path.join(dir, 'data', 'ring'), 'utf8')).toBe('abc_DEF-1\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
