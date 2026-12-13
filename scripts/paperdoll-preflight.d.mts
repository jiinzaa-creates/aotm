/** Types for the character art preflight, so a test can import it safely. */
export interface PreflightDefect {
  code: string;
  path: string;
  detail: string;
  /** The exact pixel a gate failure was found on, when it has one. */
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface PreflightReport {
  ready: boolean;
  thresholds: {
    anatomyDriftMax: number;
    fidelityMaxChanged: number;
    leakRunMin: number;
    holeMinPixels: number;
  };
  counts: {
    rigs: number;
    bases: number;
    missing: number;
    skinMasks: number;
    maskHoles: number;
    maskBlank: number;
    proofs: number;
    anatomyPass: number;
    fidelityPass: number;
    leaks: number;
    occlusionMasks: number;
    equipment: number;
    files: number;
  };
  errors: PreflightDefect[];
  missingRigs: string[];
}

export function listArt(artRoot: string): { path: string; bytes: number }[];

export function runPreflight(root?: string): PreflightReport;

export function inspectPng(
  root: string,
  file: { path: string; bytes: number },
  rig: unknown,
  fail: (code: string, path: string, detail: string, at?: { x?: number; y?: number; w?: number; h?: number }) => void,
  options?: { envelope?: boolean },
): { image: unknown; bounds: unknown } | null;
