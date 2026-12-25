import type { VdoPeer } from "./vdo";

/** A normal reconnect gets there by itself within this time. */
const SETTLE_MS = 2000;
/** Time for one try before the next. */
const TRY_MS = 10_000;
const MAX_TRIES = 5;

/**
 * Who we should ask for their picture again. After a long dropout VDO.Ninja
 * asks while the other side is still clearing its old connection. The new one
 * breaks with it, and VDO only notices about 17 s after that person is back
 * (measured 2026-12-25).
 */
export function createPictureRetry(now: () => number = Date.now) {
  /** Streams we have watched: others may have no picture for us at all. */
  let watched: ReadonlySet<string> = new Set();
  let missing: Readonly<Record<string, { nextAt: number; tries: number }>> = {};
  return {
    due: (
      peers: ReadonlyArray<Pick<VdoPeer, "streamID" | "connected" | "watched">>,
    ): string[] => {
      const here = peers.filter((p) => p.streamID && p.connected);
      watched = new Set([...watched, ...here.filter((p) => p.watched).map((p) => p.streamID!)]);
      const waiting = here
        .filter((p) => !p.watched && watched.has(p.streamID!))
        .map((p) => ({ id: p.streamID!, ...(missing[p.streamID!] ?? { nextAt: now() + SETTLE_MS, tries: 0 }) }));
      const ask = waiting.filter((w) => now() >= w.nextAt && w.tries < MAX_TRIES).map((w) => w.id);
      missing = Object.fromEntries(
        waiting.map(({ id, nextAt, tries }) => [
          id,
          ask.includes(id) ? { nextAt: now() + TRY_MS, tries: tries + 1 } : { nextAt, tries },
        ]),
      );
      return ask;
    },
    waiting: () => Object.keys(missing).length > 0,
  };
}
