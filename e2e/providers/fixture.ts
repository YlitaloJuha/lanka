// Real browser, engine, installer shell, plugin/config writes and MCP. Only the vendor scripts and CLIs are stand-ins.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test as base } from '@playwright/test';
import { ENGINE_KEY } from '../ports.ts';

const win = process.platform === 'win32';
const root = path.resolve(import.meta.dirname, '../..');
const example = (name: string) => path.join(root, 'target/debug/examples', name + (win ? '.exe' : ''));

function installer(id: 'claude' | 'codex') {
  if (win) return `
if ($env:LANKA_ENGINE_KEY) { exit 3 }
${id === 'codex' ? "if ($env:CODEX_NON_INTERACTIVE -ne '1') { exit 4 }" : ''}
$root = Split-Path -Parent $env:USERPROFILE
$bin = ${id === 'claude' ? "Join-Path $env:USERPROFILE '.local/bin'" : "Join-Path $env:LOCALAPPDATA 'Programs/OpenAI/Codex/bin'"}
Add-Content -Path "$root/${id}.installs" -Value 'install' -Encoding ASCII
if (Test-Path "$root/fail-${id}") { throw 'private installer diagnostic' }
while (Test-Path "$root/hold-${id}") { Start-Sleep -Milliseconds 100 }
New-Item -ItemType Directory -Force -Path $bin | Out-Null
Copy-Item "$root/fixture.exe" "$bin/${id}.exe"
`;
  return `set -eu
test -z "\${LANKA_ENGINE_KEY-}"
${id === 'codex' ? 'test "$CODEX_NON_INTERACTIVE" = 1' : ''}
root="$HOME/.."
echo install >> "$root/${id}.installs"
if test -f "$root/fail-${id}"; then echo 'private installer diagnostic' >&2; exit 7; fi
while test -f "$root/hold-${id}"; do sleep 0.1; done
mkdir -p "$HOME/.local/bin"
cp "$root/fixture" "$HOME/.local/bin/${id}"
chmod 755 "$HOME/.local/bin/${id}"
`;
}

async function start(dir: string) {
  const file = (name: string) => path.join(dir, name);
  for (const folder of ['home/AppData/Local', 'home/AppData/Roaming', 'data', 'claude-config', 'codex-config']) {
    mkdirSync(file(folder), { recursive: true });
  }
  copyFileSync(example('setup_provider'), file(win ? 'fixture.exe' : 'fixture'));
  for (const id of ['claude', 'codex'] as const) writeFileSync(file(id + (win ? '.ps1' : '.sh')), installer(id));

  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  await new Promise<void>((resolve) => server.close(() => resolve()));
  // Like the desktop shell, publish the local bridge address and let the engine register the app for both CLIs.
  const engine = example('setup_engine');
  writeFileSync(file('data/engine.json'), JSON.stringify({ port, key: ENGINE_KEY }), { mode: 0o600 });
  const system = process.env.SystemRoot ?? 'C:\\Windows';
  const child = spawn(engine, [], {
    cwd: dir,
    env: {
      ...(win ? { SystemRoot: system, WINDIR: system, ComSpec: path.join(system, 'System32/cmd.exe'), TEMP: dir, TMP: dir } : { TMPDIR: dir }),
      PATH: win ? path.join(system, 'System32') : '/usr/bin:/bin',
      HOME: file('home'), USERPROFILE: file('home'), LOCALAPPDATA: file('home/AppData/Local'), APPDATA: file('home/AppData/Roaming'),
      CLAUDE_CONFIG_DIR: file('claude-config'), CODEX_HOME: file('codex-config'),
      LANKA_APP_EXE: engine, LANKA_APP_DATA: file('data'), SETUP_BRIDGE: engine,
      LANKA_TEST_SETUP_DIR: dir, LANKA_TEST_TERMINAL: file('terminal.log'),
      LANKA_DB: file('data/journal.sqlite'), LANKA_LIBRARY: file('data/library'), LANKA_DATA_DIR: file('data'),
      LANKA_ENGINE_REPORT: 'stdio', LANKA_PORT: String(port), LANKA_HOST_BIND: '127.0.0.1', LANKA_ENGINE_KEY: ENGINE_KEY,
      LANKA_WEB_DIST: path.join(root, 'apps/web/dist'),
    },
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
  });
  const exited = once(child, 'exit');
  const stop = async () => {
    if (child.stdin.writable) child.stdin.end('{"t":"stop"}\n');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    try { await exited; } finally { clearTimeout(timer); }
  };
  // Use the desktop sidecar protocol. Node's extra IPC file descriptor is Unix-only in the engine.
  const lines = createInterface({ input: child.stdout });
  const ready = Promise.race([
    (async () => {
      for await (const line of lines) {
        if (!line.startsWith('lanka:')) continue;
        const message = JSON.parse(line.slice('lanka:'.length));
        if (message.t === 'ready') return;
        if (message.t === 'error') throw new Error(message.text);
      }
      throw new Error('Engine stopped before reporting ready');
    })(),
    exited.then(([code]) => { throw new Error(`Setup engine exited (${code})`); }),
  ]);
  return { file, url: `http://127.0.0.1:${port}`, ready, stop };
}

type Machine = { url: string; file(name: string): string };

export const test = base.extend<{ machine: Machine }>({
  machine: async ({ page }, use) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'lanka setup '));
    try {
      const { ready, url, file, stop } = await start(dir);
      try {
        await ready;
        await page.context().addCookies([{ url, name: 'lanka-engine', value: ENGINE_KEY, httpOnly: true, sameSite: 'Strict' }]);
        await page.goto(url);
        await page.getByPlaceholder('Your name').fill('Ann');
        await page.getByRole('button', { name: 'Trackpad', exact: true }).click();
        await page.getByRole('button', { name: 'Start', exact: true }).click();
        await use({ url, file });
      } finally { await stop(); }
    } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
  },
});
