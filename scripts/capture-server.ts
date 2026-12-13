// Receives README screenshots from the dev app (`lankaCapture`, apps/web/src/dev/capture.ts) and saves them, palette
// compressed, in docs/images. Run while `pnpm dev` is up: node scripts/capture-server.ts (127.0.0.1:5199; Ctrl+C stops).

import http from 'node:http';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sharp = createRequire(path.join(root, 'package.json'))('sharp') as (input: Buffer) => {
  png(o: { palette: boolean; quality: number; compressionLevel: number }): { toFile(p: string): Promise<{ size: number }> };
};
const out = path.join(root, 'docs/images');
const local = /^http:\/\/(([a-z0-9-]+\.)?localhost|127\.0\.0\.1)(:\d+)?$/;

http
  .createServer(async (req, res) => {
    const origin = req.headers.origin ?? '';
    if (local.test(origin)) res.setHeader('access-control-allow-origin', origin);
    if (req.method === 'OPTIONS') return res.setHeader('access-control-allow-methods', 'POST').end();
    const url = new URL(req.url ?? '/', 'http://localhost');
    const name = url.searchParams.get('name') ?? '';
    if (req.method !== 'POST' || url.pathname !== '/save' || !local.test(origin) || !/^[a-z0-9-]{1,60}$/.test(name)) {
      res.statusCode = 400;
      return res.end('POST /save?name=<a-z0-9-> from the local dev app');
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const m = /^data:image\/png;base64,(.+)$/s.exec(Buffer.concat(chunks).toString());
    if (!m) {
      res.statusCode = 400;
      return res.end('expected a PNG data URL');
    }
    await mkdir(out, { recursive: true });
    const file = path.join(out, `${name}.png`);
    const info = await sharp(Buffer.from(m[1]!, 'base64')).png({ palette: true, quality: 90, compressionLevel: 9 }).toFile(file);
    console.log(`${path.relative(root, file)} (${Math.round(info.size / 1024)} KB)`);
    res.end('ok');
  })
  .listen(5199, '127.0.0.1', () => console.log('Capture server on http://127.0.0.1:5199 — call lankaCapture(name) in the dev app.'));
