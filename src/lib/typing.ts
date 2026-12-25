/** Who is typing, by name, with the time their notice ends. */
export type TypingUsers = Record<string, number>;

/** Drops ended notices. Gives `users` itself back when none ended. */
export function stillTyping(users: TypingUsers, now: number): TypingUsers {
  const entries = Object.entries(users).filter(([, ends]) => ends > now);
  return entries.length === Object.keys(users).length
    ? users
    : Object.fromEntries(entries);
}

export function typingLabel(users: TypingUsers, selfName: string): string | null {
  const names = Object.keys(users).filter((name) => name !== selfName);
  if (names.length === 0) return null;
  return names.length === 1
    ? `${names[0]} is typing…`
    : `${names[0]} and ${names.length - 1} more typing…`;
}
