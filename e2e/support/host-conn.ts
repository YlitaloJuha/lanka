// A sync client as an engine opens a hosted doc (for the specs that probe the host's access over /sync).

import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import WebSocket from 'ws';
import * as Y from 'yjs';

export interface Conn {
  doc: Y.Doc;
  provider: HocuspocusProvider;
  socket: HocuspocusProviderWebsocket;
  readOnly: boolean;
  /** Reasons the host gave for closing this document's connection. */
  closes: string[];
  destroy(): void;
}

/** Opens a doc as an engine would; rejects with the host's reason when it refuses. */
export function connect(url: string, name: string, token: string | undefined, opts: { headers?: Record<string, string>; doc?: Y.Doc } = {}): Promise<Conn> {
  const headers = opts.headers;
  class Socket extends WebSocket {
    constructor(address: string, protocols?: string | string[]) {
      super(address, protocols, headers ? { headers } : {});
    }
  }
  const doc = opts.doc ?? new Y.Doc();
  return new Promise((resolve, reject) => {
    let readOnly = false;
    const closes: string[] = [];
    const socket = new HocuspocusProviderWebsocket({ url: url.replace(/^http/, 'ws') + '/sync', WebSocketPolyfill: Socket, maxAttempts: 1 });
    const destroy = () => {
      provider.destroy();
      socket.destroy();
    };
    const provider = new HocuspocusProvider({
      websocketProvider: socket,
      name,
      document: doc,
      token: token ?? '',
      onAuthenticated: (data: { scope: string }) => {
        readOnly = data.scope === 'readonly';
      },
      onSynced: () => resolve({ doc, provider, socket, readOnly, closes, destroy }),
      onClose: ({ event }) => {
        closes.push(event.reason);
      },
      onAuthenticationFailed: (e: { reason: string }) => {
        destroy();
        reject(new Error(e.reason));
      },
    });
    socket.on('close', ({ event }: { event: { code: number; reason: string } }) => {
      if (!provider.isSynced) {
        destroy();
        reject(new Error(`socket closed: ${event.code} ${event.reason}`));
      }
    });
    provider.attach();
  });
}
