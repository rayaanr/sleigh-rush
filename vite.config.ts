import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The game server runs separately in dev (scripts/dev-server.ts on :8787);
// Vite proxies the WebSocket and API to it so the browser talks to one origin.
export default defineConfig({
  build: {
    outDir: 'dist',
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: { main: resolve(import.meta.dirname, 'index.html'), workshop: resolve(import.meta.dirname, 'workshop.html'), gallery: resolve(import.meta.dirname, 'gallery.html') },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/ws': { target: 'ws://localhost:8787', ws: true },
      '/api': { target: 'http://localhost:8787' },
    },
  },
});
