/**
 * Which art file a worn piece or a face pick should draw for this body.
 *
 * One generic file was drawn for every build and every presentation, so it fits
 * the body it was drawn on and hangs on the others. Instead of shipping a second
 * path per item, the server names an ordered list of candidates: the most
 * specific file first, the plain file last. The client tries them in order and
 * hides the layer when every one fails, so a card never shows a broken image.
 *
 * Today no variant file exists, so the last candidate — the generic file every
 * card already drew — is the one that loads, and nothing looks different. Muse
 * can land a fitted file per item later with no server or client change.
 *
 * This module is deliberately pure: content and game code both import it, and it
 * imports nothing, so it can never close an import cycle.
 */

/** The path without its `.png`, so a suffix can be added. */
export function candidateStem(art: string): string {
  return art.replace(/\.png$/, '');
}

/**
 * Candidates for a worn item, most specific first:
 * `-<build>-<presentation>`, `-<presentation>`, `-<build>`, then the plain file.
 * A missing build or presentation simply drops the candidates that need it.
 */
export function avatarCandidates(
  art: string,
  build: string | null | undefined,
  presentation: string | null | undefined,
): string[] {
  const stem = candidateStem(art);
  const out: string[] = [];
  if (build && presentation) out.push(`${stem}-${build}-${presentation}.png`);
  if (presentation) out.push(`${stem}-${presentation}.png`);
  if (build) out.push(`${stem}-${build}.png`);
  out.push(art);
  return out;
}

/**
 * Candidates for a face pick — hair, eyes, expression — which depends on the
 * presentation only: the fitted face first, then the plain file.
 */
export function customCandidates(art: string, presentation: string | null | undefined): string[] {
  const stem = candidateStem(art);
  return presentation ? [`${stem}-${presentation}.png`, art] : [art];
}

/** A path under `web/public/art/avatar/`: one directory, one slug, one PNG. */
export const AVATAR_ART_PATH = /^[a-z0-9-]+\/[a-z0-9-]+\.png$/;

/** A build or presentation id that can be pasted into a file name. */
export const AVATAR_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
