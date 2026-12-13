// A TCP proxy in front of a server, for tests that take an engine offline: `cut()` drops every connection and refuses new
// ones until `mend()`.

import net from 'node:net';

export interface CutProxy {
  url: string;
  cut(): void;
  mend(): void;
  close(): Promise<void>;
}

export async function cutProxy(target: string, port = 0): Promise<CutProxy> {
  const to = new URL(target);
  const open = new Set<net.Socket>();
  let down = false;
  const server = net.createServer((inbound) => {
    if (down) return void inbound.destroy();
    const outbound = net.connect(Number(to.port), to.hostname);
    for (const s of [inbound, outbound]) {
      open.add(s);
      s.on('close', () => open.delete(s));
      s.on('error', () => {});
    }
    inbound.pipe(outbound).pipe(inbound);
    inbound.on('close', () => outbound.destroy());
    outbound.on('close', () => inbound.destroy());
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const at = (server.address() as net.AddressInfo).port;
  return {
    url: `http://127.0.0.1:${at}`,
    cut() {
      down = true;
      for (const s of open) s.destroy();
    },
    mend() {
      down = false;
    },
    close() {
      for (const s of open) s.destroy();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
