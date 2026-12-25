/** Limits on what other people's messages may cost this computer. */

/** Chat rows per member; agents and pasted lists stay well below it. */
export const CHAT_LIMIT = { max: 60, perMs: 10_000 };
/** Pictures per member: each one is stored on disk. */
export const PICTURE_LIMIT = { max: 30, perMs: 60_000 };
/** Copies of the chat history a member may ask for; one per person they see. */
export const CATCH_UP_LIMIT = { max: 30, perMs: 10_000 };
/** Desktop notifications per member. */
export const MENTION_LIMIT = { max: 3, perMs: 10_000 };
/**
 * Announced live builds that make us read our own copy, from everyone together.
 * They are announced again every few seconds, so a skipped one is checked soon.
 */
export const BUILD_CHECK_LIMIT = { max: 8, perMs: 10_000 };
/** Entries kept in a list with one entry per name someone sends. */
export const MAX_NAMED_ENTRIES = 100;

const MAX_KEYS = 500;

/** Returns whether `key` may go ahead now; at most `max` times per `perMs`. */
export function createRateLimit(
  { max, perMs }: { max: number; perMs: number },
  now: () => number = Date.now,
): (key: string) => boolean {
  const seen = new Map<string, number[]>();
  return (key) => {
    const at = now();
    // A clock set back must not block anyone for long.
    const recent = (seen.get(key) ?? []).filter((t) => t <= at && at - t < perMs);
    const allowed = recent.length < max;
    seen.delete(key);
    seen.set(key, allowed ? [...recent, at] : recent);
    if (seen.size > MAX_KEYS) {
      const oldest = seen.keys().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }
    return allowed;
  };
}

/**
 * Whether a chat row of a member is taken in, and may notify. One for the
 * whole app, so a reconnect or room switch doesn't start the count again.
 */
export function createChatLimits(now?: () => number) {
  const rows = createRateLimit(CHAT_LIMIT, now);
  const pictures = createRateLimit(PICTURE_LIMIT, now);
  return {
    mayShow: (message: { from: string; sender?: string; image?: string }) => {
      const member = message.sender ?? message.from;
      return rows(member) && (!message.image || pictures(member));
    },
    mayNotify: createRateLimit(MENTION_LIMIT, now),
    mayCatchUp: createRateLimit(CATCH_UP_LIMIT, now),
  };
}

/**
 * `record` with one entry set, without the oldest ones above `max`. A known
 * entry keeps its place, so lists on screen don't jump.
 */
export function withNewest<T>(
  record: Readonly<Record<string, T>>,
  key: string,
  value: T,
  max: number = MAX_NAMED_ENTRIES,
): Record<string, T> {
  const entries = Object.entries({ ...record, [key]: value });
  return Object.fromEntries(entries.slice(-max));
}
