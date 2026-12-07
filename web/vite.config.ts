import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

// Preview hostnames are per-machine and change on restore, so they are passed in
// at launch rather than committed. Space- or comma-separated list.
const allowedHosts = (process.env.VITE_ALLOWED_HOSTS ?? '')
  .split(/[,\s]+/)
  .map((host) => host.trim())
  .filter(Boolean);

export default defineConfig({
  root: here,
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    ...(allowedHosts.length ? { allowedHosts } : {}),
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false },
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
    },
  },
  build: {
    outDir: resolve(here, '../dist'),
    emptyOutDir: true,
    sourcemap: false,
  },
});
