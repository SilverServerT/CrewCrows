/**
 * Merge new loudness levels into the known ones. Returns `prev` itself when
 * nothing changed: loudness messages arrive about 20 times a second, also in
 * silence, and a new object would re-render the whole shell each time.
 */
export function mergeLevels(
  prev: Record<string, number>,
  next: Record<string, number>,
): Record<string, number> {
  const same = Object.entries(next).every(([id, level]) => prev[id] === level);
  return same ? prev : { ...prev, ...next };
}
