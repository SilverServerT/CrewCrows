/** Clocks differ a little; a time further ahead than this is wrong. */
export const PEER_CLOCK_SLACK_MS = 10 * 60_000;

/**
 * A time that came from someone else's computer, or undefined when it is not
 * usable. A time in the future would win from every later message or change.
 */
export function peerTime(
  value: unknown,
  now: number = Date.now(),
): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return value <= now + PEER_CLOCK_SLACK_MS ? value : undefined;
}
