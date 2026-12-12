/**
 * The client half of the art candidates: pure, so a test can run it.
 *
 * The server sends an ordered list of files per worn item and per fitted face
 * pick. The card draws the first, and on every error asks this function for the
 * next. `null` means every candidate failed, and the card hides the layer — it
 * never shows a broken image or a placeholder shape.
 */

/** The candidate to try after `failed`, or null when the list is spent. */
export function nextArtCandidate(candidates: readonly string[], failed: string): string | null {
  const index = candidates.indexOf(failed);
  if (index < 0) return candidates[0] ?? null;
  return candidates[index + 1] ?? null;
}
