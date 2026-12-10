/**
 * Build identity for a deployment.
 *
 * `scripts/release.mjs` writes `dist/release.json` after a build. The server reads
 * it once and reports it on `GET /api/version`, so a deploy check can prove which
 * commit, bundle and content version is actually running. Without a manifest the
 * process is a development build: it reports `source: dev` and no build time
 * rather than inventing an identity.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CONTENT_VERSION } from './content/index.ts';

export interface ReleaseInfo {
  version: string;
  contentVersion: string;
  commit: string | null;
  builtAt: number | null;
  source: 'manifest' | 'dev';
}

export interface ReleaseManifest extends ReleaseInfo {
  node: string;
}

const COMMIT = /^[0-9a-f]{7,40}$/i;

/**
 * Where the built client lives. This module is imported by `scripts/release.mjs`, which runs in
 * the build step before any runtime secret exists, so it must not import `server/config.ts`:
 * that module validates `DATABASE_URL` when it loads and would fail the build, not the server.
 */
export function distDirectory(): string {
  return resolve(process.env.MULTIVERSE_DIST ?? 'dist');
}

/** A commit is a 7–40 character hex id; anything else is treated as unknown. */
export function validCommit(value: unknown): string | null {
  return typeof value === 'string' && COMMIT.test(value) ? value : null;
}

export function packageVersion(): string {
  try {
    const parsed = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version?: unknown;
    };
    return typeof parsed.version === 'string' ? parsed.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/** Reads and validates `release.json`. A malformed manifest is the same as none. */
export function readReleaseManifest(dir: string): ReleaseManifest | null {
  try {
    const parsed = JSON.parse(readFileSync(join(dir, 'release.json'), 'utf8')) as Record<string, unknown>;
    const version = typeof parsed.version === 'string' ? parsed.version.trim() : '';
    const contentVersion = typeof parsed.contentVersion === 'string' ? parsed.contentVersion.trim() : '';
    const builtAt = Number(parsed.builtAt);
    if (!version || version.length > 32) return null;
    if (!contentVersion || contentVersion.length > 64) return null;
    if (!Number.isFinite(builtAt) || builtAt <= 0) return null;
    return {
      version,
      contentVersion,
      commit: validCommit(parsed.commit),
      builtAt,
      node: typeof parsed.node === 'string' ? parsed.node : process.version,
      source: 'manifest',
    };
  } catch {
    return null;
  }
}

/** Writes the manifest the runtime reads. Used by `scripts/release.mjs`. */
export function writeReleaseManifest(
  dir: string,
  info: { version: string; contentVersion: string; commit: string | null; builtAt: number; node?: string },
): ReleaseManifest {
  const manifest: ReleaseManifest = {
    version: info.version,
    contentVersion: info.contentVersion,
    commit: validCommit(info.commit),
    builtAt: info.builtAt,
    node: info.node ?? process.version,
    source: 'manifest',
  };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'release.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}

let cached: ReleaseInfo | null = null;

/** The identity of this process: the manifest if present, otherwise development. */
export function releaseInfo(): ReleaseInfo {
  if (cached) return cached;
  const manifest = readReleaseManifest(distDirectory());
  if (manifest) {
    cached = {
      version: manifest.version,
      contentVersion: manifest.contentVersion,
      commit: manifest.commit,
      builtAt: manifest.builtAt,
      source: 'manifest',
    };
    return cached;
  }
  cached = {
    version: packageVersion(),
    contentVersion: CONTENT_VERSION,
    commit: validCommit(process.env.GIT_COMMIT),
    builtAt: null,
    source: 'dev',
  };
  return cached;
}

/** Test hook: forget the cached identity after changing the manifest or environment. */
export function resetReleaseInfo(): void {
  cached = null;
}
