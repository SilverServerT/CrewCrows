/**
 * Notices when someone's connection drops, from VDO.Ninja's own numbers.
 *
 * VDO keeps a dropped guest "connected" for about 13 s and shows a frozen
 * picture, while a guest who leaves is gone within 0.1 s (measured
 * 2026-12-24). The bytes received from them stop at once, so a stream that
 * was sending and then shows no new bytes in a newer measurement is lost.
 * VDO measures every 3 s, so this takes 4 to 7 s.
 *
 * Someone without a camera and with a muted mic sends nothing even when all
 * is well: only use this for people with a live camera.
 */

/** A shorter gap is a hiccup and shows nothing. */
export const LOST_AFTER_MS = 4000;
/** How long a lost person keeps their seat, counted from the last bytes. */
export const LOST_HOLD_MS = 34_000;

export type LinkSample = { bytes: number; measuredAt: number };

type Link = LinkSample & {
  /** When bytes last came in, or null if we never saw them arrive. */
  flowedAt: number | null;
  /** A measurement after that showed nothing new. */
  silent: boolean;
  lost: boolean;
};

export type LinkMap = Readonly<Record<string, Link>>;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

/** Bytes received per stream ID, from a `getFreshStats` answer. */
export function parseInboundLinks(
  payload: Record<string, unknown>,
): Record<string, LinkSample> {
  const samples: Record<string, LinkSample> = {};
  for (const [streamID, entry] of Object.entries(
    record(record(payload.stats).inbound),
  )) {
    const link = record(record(entry)["Peer-to-Peer_Connection"]);
    const bytes = link._bytesReceived;
    const measuredAt = link._timestamp;
    if (typeof bytes !== "number" || typeof measuredAt !== "number") continue;
    samples[streamID] = { bytes, measuredAt };
  }
  return samples;
}

function nextLink(prev: Link | undefined, sample: LinkSample, now: number): Link {
  if (!prev) return { ...sample, flowedAt: null, silent: false, lost: false };
  // Any change counts: a reconnected stream starts counting again.
  if (sample.bytes !== prev.bytes) {
    return { ...sample, flowedAt: now, silent: false, lost: false };
  }
  return { ...prev, silent: prev.silent || sample.measuredAt > prev.measuredAt };
}

export function updateLinks(
  prev: LinkMap,
  samples: Record<string, LinkSample>,
  now: number,
  /** Streams whose camera was switched off: silence means nothing there. */
  cameraOff: ReadonlySet<string> = new Set(),
): LinkMap {
  const next: Record<string, Link> = {};
  for (const id of new Set([...Object.keys(prev), ...Object.keys(samples)])) {
    const before = prev[id];
    const sample = samples[id];
    // Not reported any more: someone who left, unless they were lost already.
    if (!sample && !before?.lost) continue;
    const link = sample ? nextLink(before, sample, now) : before!;
    const quietFor = link.flowedAt === null ? 0 : now - link.flowedAt;
    if (cameraOff.has(id) || quietFor >= LOST_HOLD_MS) {
      if (sample) next[id] = { ...link, flowedAt: null, silent: false, lost: false };
      continue;
    }
    next[id] = { ...link, lost: link.lost || (link.silent && quietFor >= LOST_AFTER_MS) };
  }
  return next;
}

/** Lost streams, with the moment their last bytes came in. */
export function lostSince(links: LinkMap): Record<string, number> {
  return Object.fromEntries(
    Object.entries(links).flatMap(([id, link]) =>
      link.lost && link.flowedAt !== null ? [[id, link.flowedAt]] : [],
    ),
  );
}
