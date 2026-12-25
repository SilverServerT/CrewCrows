/** Characters that fit on the first line with the version number behind it. */
export const FIRST_LINE_CHARS = 10;

/**
 * Split a crew name for the sidebar header: as many whole words as fit next
 * to the version number, then the rest. Always at least one word.
 */
export function crewNameLines(name: string): { first: string; rest: string } {
  const words = name.trim().split(/\s+/);
  const fits = words.filter(
    (_, i) => i === 0 || words.slice(0, i + 1).join(" ").length <= FIRST_LINE_CHARS,
  );
  return { first: fits.join(" "), rest: words.slice(fits.length).join(" ") };
}
