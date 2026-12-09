#!/usr/bin/env node
// Starts the authoritative game server and the Vite dev server together.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const children = [];
let shuttingDown = false;

// The Vite proxy forwards the internal upstream as Host, so the server's
// same-origin POST check needs the public preview hosts explicitly. Keep the
// dev runner's two allowlists in sync unless an operator set ALLOWED_ORIGINS.
const previewHosts = (process.env.VITE_ALLOWED_HOSTS ?? '')
  .split(/[,\s]+/)
  .map((host) => host.trim())
  .filter(Boolean);
const childEnv = { ...process.env };
if (!childEnv.ALLOWED_ORIGINS && previewHosts.length > 0) childEnv.ALLOWED_ORIGINS = previewHosts.join(',');

function run(name, cmd, args, color) {
  const child = spawn(cmd, args, {
    cwd: root,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const tag = `\u001b[${color}m[${name}]\u001b[0m`;
  const pipe = (stream, target) => {
    let buf = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        target.write(`${tag} ${line}\n`);
      }
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(`${tag} exited (code=${code} signal=${signal}); stopping dev cluster`);
    shutdown(code ?? 1);
  });
  children.push(child);
  return child;
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      /* already gone */
    }
  }
  setTimeout(() => process.exit(code), 250);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

run('server', process.execPath, ['--no-warnings', 'server/index.ts'], '36');
run('web', process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'), '--config', 'web/vite.config.ts'], '35');
