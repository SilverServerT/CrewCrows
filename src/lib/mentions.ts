export type MentionToken = {
  /** Index of the `@` in the draft text. */
  start: number;
  /** Text typed after `@` up to the cursor. */
  query: string;
};

/**
 * Find an `@query` token ending exactly at the cursor, preceded by the
 * start of the text or whitespace (so `user@host` never triggers).
 * Returns null when the cursor is not inside a mention token.
 */
export function findMentionToken(text: string, cursor: number): MentionToken | null {
  const upto = text.slice(0, cursor);
  const match = upto.match(/(?:^|\s)@([\p{L}\p{N}_-]*)$/u);
  if (!match || match[1] === undefined) return null;
  const query = match[1];
  return { start: upto.length - query.length - 1, query };
}

/**
 * Rank candidates for a mention query: prefix matches first (alphabetical),
 * then substring matches (alphabetical). Empty query returns all, capped.
 */
export function rankMentionCandidates(
  candidates: string[],
  query: string,
  limit = 8,
): string[] {
  const q = query.toLowerCase();
  const matches = candidates.filter((name) =>
    name.toLowerCase().includes(q),
  );
  matches.sort((a, b) => {
    const aStarts = a.toLowerCase().startsWith(q) ? 0 : 1;
    const bStarts = b.toLowerCase().startsWith(q) ? 0 : 1;
    if (aStarts !== bStarts) return aStarts - bStarts;
    return a.localeCompare(b);
  });
  return matches.slice(0, limit);
}

/** Replace the mention token range with `@Name ` (trailing space included). */
export function replaceMention(
  text: string,
  token: MentionToken,
  end: number,
  name: string,
): string {
  const insert = `@${name} `;
  return text.slice(0, token.start) + insert + text.slice(end);
}
