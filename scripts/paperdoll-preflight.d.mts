/** Types for the character art preflight, so a test can import it safely. */
export interface PreflightDefect {
  code: string;
  path: string;
  detail: string;
}

export interface PreflightReport {
  ready: boolean;
  counts: {
    rigs: number;
    bases: number;
    missing: number;
    skinMasks: number;
    equipment: number;
    files: number;
  };
  errors: PreflightDefect[];
  missingRigs: string[];
}

export interface PngHeader {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  compression: number;
  filter: number;
  interlace: number;
}

export function readPng(buffer: Buffer): {
  header?: PngHeader | null;
  hasTrns?: boolean;
  hasIdat?: boolean;
  ended?: boolean;
  idat?: Buffer[];
  error?: string;
};

export function alphaBounds(png: {
  header?: PngHeader | null;
  hasTrns?: boolean;
  idat?: Buffer[];
}): { minX: number; minY: number; maxX: number; maxY: number; empty: false } | { empty: true } | null;

export function listArt(artRoot: string): { path: string; bytes: number }[];

export function runPreflight(root?: string): PreflightReport;

export function inspectPng(
  root: string,
  file: { path: string; bytes: number },
  rig: unknown,
  fail: (code: string, path: string, detail: string) => void,
  options?: { envelope?: boolean },
): string | null;
