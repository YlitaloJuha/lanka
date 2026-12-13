// The engine's answers for the scenes: `/api/…` calls get the demo data (demo.ts) instead of going out, so the components
// fetch as they always do. A call with no answer is a 404 and a console warning. The collab socket gets a small host
// speaking Hocuspocus's own messages, for the docs a scene seeds (`seedDoc`); every other doc waits, unsynced, as offline.

import * as Y from 'yjs';
import { answer } from './demo.ts';

let pending = 0;
let lastDone = 0;

// --- The host's docs ---

const seeds = new Map<string, (doc: Y.Doc) => void>();
const hosted = new Map<string, Y.Doc>();

/** What the host has in a doc when the app first asks for it. */
export function seedDoc(name: string, seed: (doc: Y.Doc) => void) {
  seeds.set(name, seed);
}

function hostDoc(name: string): Y.Doc | undefined {
  const seed = seeds.get(name);
  if (!seed) return undefined;
  let doc = hosted.get(name);
  if (!doc) {
    doc = new Y.Doc();
    seed(doc);
    hosted.set(name, doc);
  }
  return doc;
}

// --- lib0's varints, as Hocuspocus frames its messages ---

function writer() {
  const out: number[] = [];
  const w = {
    uint(n: number) {
      while (n > 0x7f) {
        out.push(0x80 | (n & 0x7f));
        n = Math.floor(n / 128);
      }
      out.push(n);
      return w;
    },
    bytes(b: Uint8Array) {
      w.uint(b.length);
      out.push(...b);
      return w;
    },
    string: (s: string) => w.bytes(new TextEncoder().encode(s)),
    done: () => new Uint8Array(out),
  };
  return w;
}

function reader(b: Uint8Array) {
  let at = 0;
  const r = {
    uint() {
      let n = 0;
      let shift = 1;
      for (;;) {
        const byte = b[at++]!;
        n += (byte & 0x7f) * shift;
        shift *= 128;
        if (byte < 0x80) return n;
      }
    },
    bytes: () => {
      const len = r.uint();
      return b.subarray(at, (at += len));
    },
    string: () => new TextDecoder().decode(r.bytes()),
  };
  return r;
}

const SYNC = 0;
const AUTH = 2;
const SYNC_STATUS = 8;
const [STEP1, STEP2] = [0, 1];
const AUTHENTICATED = 2;

/** The host's replies to one message from the app. */
function hostReplies(message: Uint8Array): Uint8Array[] {
  const r = reader(message);
  const name = r.string();
  const type = r.uint();
  const doc = hostDoc(name);
  if (!doc) return [];
  if (type === AUTH) return [writer().string(name).uint(AUTH).uint(AUTHENTICATED).string('read-write').done()];
  if (type !== SYNC) return [];
  const step = r.uint();
  const data = r.bytes();
  if (step === STEP1) return [writer().string(name).uint(SYNC).uint(STEP2).bytes(Y.encodeStateAsUpdate(doc, data)).done()];
  Y.applyUpdate(doc, data);
  return [writer().string(name).uint(SYNC_STATUS).uint(1).done()];
}

/** The collab socket opens on the host above; other live connections (events) wait for ever. */
class Socket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readyState = 0;
  binaryType = 'arraybuffer';
  url: string;
  constructor(url: string) {
    super();
    this.url = url;
    if (new URL(url, location.href).pathname === '/collab') {
      setTimeout(() => {
        this.readyState = 1;
        this.dispatchEvent(new Event('open'));
      });
    }
  }
  send(data: ArrayBuffer | Uint8Array) {
    for (const reply of hostReplies(data instanceof Uint8Array ? data : new Uint8Array(data))) setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: reply.slice().buffer })));
  }
  close() {
    this.readyState = 3;
  }
}

export function installFakeApi() {
  window.WebSocket = Socket as unknown as typeof WebSocket;
  window.EventSource = Socket as unknown as typeof EventSource;
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (!url.pathname.startsWith('/api/')) return real(input, init);
    pending++;
    try {
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const got = await answer(method, url);
      if (got === undefined) {
        console.warn(`scenes: no answer for ${method} ${url.pathname}${url.search}`);
        return Response.json({ error: 'Not in the demo' }, { status: 404 });
      }
      return got instanceof Response ? got : Response.json(got);
    } finally {
      pending--;
      lastDone = performance.now();
    }
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** No call open for a while and nothing still loading: what shows has settled. */
export async function settled(quiet = 400, limit = 8000) {
  const end = performance.now() + limit;
  while (performance.now() < end) {
    await sleep(100);
    const loading = document.querySelector('.throbber, .loading, [aria-busy="true"]');
    if (!pending && !loading && performance.now() - lastDone > quiet) return;
  }
  console.warn('scenes: still busy after', limit, 'ms');
}
