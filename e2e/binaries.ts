// The Rust binaries the browser tests start, as `cargo build -p lanka-engine -p lanka-host` leaves them (e2e/server.ts builds them first).

import path from 'node:path';

const root = path.join(import.meta.dirname, '..');

export const ENGINE_BIN = path.join(root, 'target/debug/lanka-engine');
export const HOST_BIN = path.join(root, 'target/debug/lanka-host');
