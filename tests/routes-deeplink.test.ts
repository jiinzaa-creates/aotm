import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { makeRouter, serveStatic } from '../server/http.ts';
import type { RouteDef } from '../server/http.ts';

function fakeRequest(method: string, url: string, headers: Record<string, string> = {}): IncomingMessage {
  return { method, url, headers, socket: { remoteAddress: '127.0.0.1' } } as unknown as IncomingMessage;
}

function fakeResponse(): ServerResponse & { statusCode: number; headers: Record<string, string>; body: Buffer } {
  const res = {
    statusCode: 0,
    headers: {} as Record<string, string>,
    body: Buffer.alloc(0),
    writeHead(status: number, headers: Record<string, string>) {
      this.statusCode = status;
      this.headers = headers;
      return this;
    },
    end(body?: Buffer | string) {
      if (body) this.body = typeof body === 'string' ? Buffer.from(body) : Buffer.from(new Uint8Array(body));
    },
  };
  return res as unknown as ServerResponse & { statusCode: number; headers: Record<string, string>; body: Buffer };
}

test('a malformed percent-encoded route param is a 404, not a crash', async () => {
  const routes: RouteDef[] = [
    { method: 'GET', path: '/api/profile/:name', handler: (ctx) => ctx.json(200, { ok: true }), public: true },
  ];
  const handle = makeRouter(routes);
  const res = fakeResponse();
  const handled = await handle(fakeRequest('GET', '/api/profile/%E0%A4%A'), res);
  assert.equal(handled, true);
  assert.equal(res.statusCode, 404);
});

test('serveStatic returns false for a malformed percent-encoded path', async () => {
  const dist = mkdtempSync(tmpdir() + '/aotm-static-');
  writeFileSync(dist + '/index.html', '<!doctype html>');
  const res = fakeResponse();
  const served = await serveStatic(fakeRequest('GET', '/%E0%A4%A'), res, dist);
  assert.equal(served, false);
});