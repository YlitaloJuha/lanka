// The admin page lanka-host embeds is the one the source builds, small, and loads only itself.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { BUDGET, OUT, buildPage, type PageFile } from './build.ts';

describe('The host admin page', () => {
  it('is fresh (run `node apps/host-admin/build.ts`), within budget and loads only its own files', async () => {
    const built = await buildPage();
    let size = 0;
    for (const name of Object.keys(built) as PageFile[]) {
      expect(readFileSync(path.join(OUT, name), 'utf8'), `${name} is stale`).toBe(built[name]);
      size += built[name].length;
    }
    expect(size).toBeLessThan(BUDGET);
    const html = built['index.html'];
    expect([...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]!.slice(0, 20))).toEqual(['data:image/svg+xml,%', '/admin.css', '/admin.js']);
    expect(built['admin.css']).not.toMatch(/@import|url\(\s*["']?(?!data:)/);
  }, 30_000);
});

describe('Remote administration', () => {
  it('uses the admin path, clears the session on sign-out and rejects late responses', async () => {
    const storage = new Map<string, string>();
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal('location', new URL('https://host.example/admin/'));
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    vi.stubGlobal('fetch', fetch);
    try {
      const api = await import('./src/api.ts');
      const code = 'a'.repeat(43);
      expect(api.adminToken(`https://host.example/admin/#t=${code}`)).toBe(code);
      expect(api.adminToken(`https://other.example/admin/#t=${code}`)).toBeUndefined();
      expect(api.adminToken(code)).toBe(code);
      fetch.mockResolvedValueOnce(Response.json({ session: 'session' }));
      await api.signIn(code);
      expect(fetch).toHaveBeenLastCalledWith('/admin/api/sign-in', expect.objectContaining({ method: 'POST' }));
      const late = Promise.withResolvers<Response>();
      fetch.mockReturnValueOnce(late.promise);
      const old = api.call('people.list');
      fetch.mockResolvedValueOnce(Response.json({ ok: true }));
      await api.signOut();
      expect(fetch).toHaveBeenLastCalledWith('/admin/api/sign-out', expect.objectContaining({ headers: expect.objectContaining({ 'x-lanka-admin': 'session' }) }));
      expect(api.signedIn()).toBe(false);
      expect(storage.size).toBe(0);
      late.resolve(Response.json({ ok: true, result: [] }));
      await expect(old).rejects.toThrow();
      fetch.mockResolvedValueOnce(Response.json({ session: 'new session' }));
      await api.signIn(code);
      fetch.mockResolvedValueOnce(Response.json({ error: 'Session expired' }, { status: 401 }));
      await expect(api.call('health')).rejects.toThrow('Session expired');
      expect(storage.size).toBe(0);
      vi.useFakeTimers();
      const session = { headers: { 'x-lanka-session-ttl': '10' } };
      fetch.mockResolvedValueOnce(Response.json({ session: 'short session' }, session));
      await api.signIn(code);
      vi.advanceTimersByTime(6000);
      fetch.mockResolvedValueOnce(Response.json({ result: {} }, session));
      await api.call('health');
      vi.advanceTimersByTime(5000);
      expect(api.signedIn()).toBe(true);
      vi.advanceTimersByTime(5000);
      expect(api.signedIn()).toBe(false);
      expect(storage.size).toBe(0);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
