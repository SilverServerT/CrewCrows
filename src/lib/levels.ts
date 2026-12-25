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

type Levels = Record<string, number>;

/** Loudness outside React state, so only the meters render when it changes. */
export function createLevelStore() {
  let current: Levels = {};
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (update: Levels | ((prev: Levels) => Levels)) => {
      const next = typeof update === "function" ? update(current) : update;
      if (next === current) return;
      current = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type LevelStore = ReturnType<typeof createLevelStore>;

/** Own level: the learned stream, else the one key that matches no peer. */
export function ownLevel(
  levels: Levels,
  selfId: string | null,
  peers: ReadonlyArray<{ streamID?: string; label?: string }>,
): number | null {
  if (selfId && levels[selfId] !== undefined) return levels[selfId];
  const unmatched = Object.keys(levels).filter(
    (id) => !peers.some((p) => p.streamID === id || p.label === id),
  );
  return unmatched.length === 1 ? (levels[unmatched[0]!] ?? null) : null;
}
