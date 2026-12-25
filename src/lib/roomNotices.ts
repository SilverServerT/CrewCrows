/** The first room, other than the one you are in, with more people than before. */
export function busierRoom(
  before: Record<string, number>,
  now: Record<string, number>,
  hereId: string | null,
): { id: string; count: number } | null {
  for (const [id, count] of Object.entries(now)) {
    if (id !== hereId && count > (before[id] ?? 0)) return { id, count };
  }
  return null;
}
