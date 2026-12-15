import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORLDS } from '../server/content/worlds.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('index.html carries the public metadata and preview image', () => {
  const html = readFileSync(resolve(ROOT, 'web/index.html'), 'utf8');
  assert.match(html, /<meta property="og:title"/);
  assert.match(html, /<meta property="og:description"/);
  assert.match(html, /<meta property="og:image" content="https:\/\/aotm\.onrender\.com\/art\/hero\.jpg"/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image"/);
  assert.match(html, /<link rel="canonical" href="https:\/\/aotm\.onrender\.com\/"/);
  assert.match(html, /<meta name="theme-color"/);
  assert.match(html, /<link rel="icon"/);
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, new RegExp(`${WORLDS.length} worlds`));
});

test('robots.txt blocks private routes and names the canonical sitemap', () => {
  const robots = readFileSync(resolve(ROOT, 'web/public/robots.txt'), 'utf8');
  assert.match(robots, /Disallow: \/api\//);
  assert.match(robots, /Disallow: \/ws/);
  assert.match(robots, /Disallow: \/metrics/);
  assert.match(robots, /Sitemap: https:\/\/aotm\.onrender\.com\/sitemap\.xml/);
});

test('sitemap only uses the live host', () => {
  const sitemap = readFileSync(resolve(ROOT, 'web/public/sitemap.xml'), 'utf8');
  assert.match(sitemap, /https:\/\/aotm\.onrender\.com\//);
  assert.doesNotMatch(sitemap, /localhost|127\.0\.0\.1|github\.io/);
});

test('shipped metadata contains no localhost or staging host', () => {
  for (const file of ['web/index.html', 'web/public/robots.txt', 'web/public/sitemap.xml', 'web/public/manifest.webmanifest']) {
    const text = readFileSync(resolve(ROOT, file), 'utf8');
    assert.doesNotMatch(text, /localhost|127\.0\.0\.1|staging/i, file);
  }
});