// One request to a running host's admin socket (`apps/host-rs/src/admin/socket.ts`'s counterpart): the key file in the data folder, one JSON line.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** Unix socket paths are short (104 bytes on macOS). */
const MAX_SOCKET_PATH = 100;

function adminAddress(data: string): string {
  const id = createHash('sha256').update(path.resolve(data)).digest('hex').slice(0, 16);
  if (process.platform === 'win32') return `\\\\.\\pipe\\lanka-host-${id}`;
  const inFolder = path.join(data, 'admin.sock');
  return Buffer.byteLength(inFolder) <= MAX_SOCKET_PATH ? inFolder : path.join(tmpdir(), `lanka-host-${id}.sock`);
}

export async function callAdmin(data: string, op: string, args: Record<string, unknown> = {}): Promise<any> {
  const key = readFileSync(path.join(data, 'admin.key'), 'utf8').trim();
  const answer = await new Promise<string>((resolve, reject) => {
    const socket = net.connect(adminAddress(data));
    let got = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(JSON.stringify({ key, op, args }) + '\n'));
    socket.on('data', (d: string) => (got += d));
    socket.on('end', () => resolve(got));
    socket.on('error', reject);
  });
  const res = JSON.parse(answer) as { ok: boolean; result?: unknown; error?: string };
  if (!res.ok) throw new Error(res.error ?? 'The host refused');
  return res.result;
}
