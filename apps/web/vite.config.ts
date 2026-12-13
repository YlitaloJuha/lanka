import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const server = `http://127.0.0.1:${process.env.LANKA_PORT ?? 3000}`;

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.LANKA_WEB_PORT ?? 5173),
    strictPort: !!process.env.LANKA_WEB_PORT,
    proxy: {
      // Keep the browser's Host so the server sees the same origin the page uses
      '/api': { target: server, changeOrigin: false, xfwd: true },
      '/mcp': { target: server, changeOrigin: false, xfwd: true },
      '/collab': { target: server.replace('http', 'ws'), ws: true, changeOrigin: false, xfwd: true },
    },
  },
});
