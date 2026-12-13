// The v1 desktop app's folder as a fixture (v1-desktop/, made by the v1 code with made-up content: its README says how).

import { readFileSync } from 'node:fs';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';

const FIXTURE = path.join(import.meta.dirname, 'v1-desktop');
/** Its one account, the person after the move. */
export const V1_USER = { id: 'g7uWTmvbApIwFNyyoB6nYT2ARmaWuyBS', name: 'Ann' };

/** Lays the fixture out in `appData`: `data/` (database, library, uploads) beside the launcher's, Caddy's and the desktop host's files. */
export async function copyV1Desktop(appData: string): Promise<void> {
  const skip = new Set(['lanka.sqlite.gz', 'README.md'].map((n) => path.join(FIXTURE, n)));
  await cp(FIXTURE, appData, { recursive: true, filter: (from) => !skip.has(from) });
  const data = path.join(appData, 'data');
  await writeFile(path.join(data, 'lanka.sqlite'), gunzipSync(readFileSync(path.join(FIXTURE, 'lanka.sqlite.gz'))));
  for (const d of ['chat-files', 'project-files', 'backups']) await mkdir(path.join(data, d), { recursive: true });
  await mkdir(path.join(appData, 'logs'), { recursive: true });
  await writeFile(path.join(appData, 'logs', 'caddy.log'), '{"msg":"serving"}\n');
  // The trash keeps a canvas 30 days: the fixture's one stays recent
  const db = new DatabaseSync(path.join(data, 'lanka.sqlite'));
  db.prepare('UPDATE canvas_trash SET deleted_at = ?').run(new Date(Date.now() - 86_400_000).toISOString());
  db.close();
}
