/**
 * Sound throttling for external/agent whisper intake (docs/TECHNICAL.md §17).
 *
 * A burst of image jobs must not overlap dozens of whisper chimes. This pure
 * helper coalesces chimes to one per cooldown window while leaving image
 * posting untouched (every image job still posts as before).
 */

/** Minimum gap between whisper chimes during a burst. */
export const BURST_CHIME_MIN_GAP_MS = 3_000;

/**
 * Pure chime cooldown: true when a chime should play at `now`. A single
 * first chime always plays; subsequent chimes wait at least `minGapMs`.
 * A backwards clock tick suppresses (never double-chimes).
 */
export function shouldPlayBurstChime(
  now: number,
  lastPlayedAt: number | null | undefined,
  minGapMs: number = BURST_CHIME_MIN_GAP_MS,
): boolean {
  if (!Number.isFinite(now)) return false;
  if (
    lastPlayedAt === null ||
    lastPlayedAt === undefined ||
    !Number.isFinite(lastPlayedAt)
  ) {
    return true;
  }
  const gap =
    minGapMs === undefined || !Number.isFinite(minGapMs) || minGapMs < 0
      ? BURST_CHIME_MIN_GAP_MS
      : Math.floor(minGapMs);
  const elapsed = now - lastPlayedAt;
  return elapsed >= 0 && elapsed >= gap;
}
