import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { copyFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

// Preview hostnames are per-machine and change on restore, so they are passed in
// at launch rather than committed. Space- or comma-separated list.
const allowedHosts = (process.env.VITE_ALLOWED_HOSTS ?? '')
  .split(/[,\s]+/)
  .map((host) => host.trim())
  .filter(Boolean);

/**
 * Where the built page is served from. GitHub Pages puts a project site under
 * `/<repo>/`, so the deploy workflow passes that path in; everything else keeps
 * `/`. A wrong value is a build error, not a broken link in production.
 */
function basePath(raw: string | undefined): string {
  const value = (raw ?? '/').trim() || '/';
  if (value === '/') return '/';
  if (!value.startsWith('/')) {
    throw new Error(`VITE_BASE_PATH must start with "/" (got "${value}").`);
  }
  return value.endsWith('/') ? value : `${value}/`;
}

/**
 * The game server's address for a Pages-hosted client. Empty means same origin,
 * which is how the container deployment serves the client and the API together.
 */
function apiBase(raw: string | undefined): string {
  const value = (raw ?? '').trim().replace(/\/+$/, '');
  if (!value) return '';
  if (!/^https?:\/\//.test(value)) {
    throw new Error(`VITE_API_BASE must be an absolute http(s) URL (got "${value}").`);
  }
  if (process.env.NODE_ENV === 'production' && value.startsWith('http://')) {
    throw new Error('VITE_API_BASE must use https in a production build: the browser blocks mixed content.');
  }
  return value;
}

const base = basePath(process.env.VITE_BASE_PATH);
const api = apiBase(process.env.VITE_API_BASE);
const socket = (process.env.VITE_WS_URL ?? '').trim();

/**
 * GitHub Pages has no server. Two files make it behave like the container build:
 * `404.html` answers an unknown path with the app shell (so a refresh or a deep
 * link boots the client instead of a Pages error page), and `.nojekyll` stops
 * Pages from hiding files whose names start with an underscore.
 */
function pagesFiles() {
  const outDir = resolve(here, '../dist');
  return {
    name: 'pages-fallback',
    apply: 'build' as const,
    closeBundle() {
      copyFileSync(join(outDir, 'index.html'), join(outDir, '404.html'));
      writeFileSync(join(outDir, '.nojekyll'), '');
    },
  };
}

export default defineConfig({
  root: here,
  base,
  plugins: [react(), pagesFiles()],
  // The client reads these three constants and nothing else from the environment.
  define: {
    __API_BASE__: JSON.stringify(api),
    __WS_URL__: JSON.stringify(socket),
    // Same-origin calls keep the page's sub-path, so a client served at /aotm/
    // asks for /aotm/api/... and not for the domain root.
    __BASE_PATH__: JSON.stringify(base),
  },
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
