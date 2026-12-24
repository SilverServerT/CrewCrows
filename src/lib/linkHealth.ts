/**
 * Notices when someone's picture stops, from VDO.Ninja's own numbers.
 *
 * VDO keeps a dropped guest "connected" for about 13 s and shows a frozen
 * picture, while a guest who leaves is gone within 0.1 s. So we count the
 * pictures that come in. Bytes don't work: a muted phone in the background
 * keeps sending silence, as much as a small camera (measured 2026-12-24).
 * VDO measures every 3 to 4 s, so noticing takes 4 to 8 s.
 *
 * A camera that is switched off sends no pictures either: only use this for
 * people with a live camera.
 */

/** A shorter gap is a hiccup and shows nothing. */
export const LOST_AFTER_MS = 4000;
/** How long a lost person keeps their seat, counted from the last picture. */
export const LOST_HOLD_MS = 34_000;

export type LinkSample = { pictures: number; measuredAt: number };

type Link = LinkSample & {
  /** When a picture last came in, or null if we never saw one arrive. */
  flowedAt: number | null;
  /** A measurement after that showed no picture. */
  silent: boolean;
  lost: boolean;
};

export type LinkMap = Readonly<Record<string, Link>>;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

/** Pictures received per stream ID, from a `getStats` answer. */
export function parseInboundLinks(
  payload: Record<string, unknown>,
): Record<string, LinkSample> {
  const samples: Record<string, LinkSample> = {};
  for (const [streamID, entry] of Object.entries(
    record(record(payload.stats).inbound),
  )) {
    const measuredAt = record(record(entry)["Peer-to-Peer_Connection"])._timestamp;
    // A swapped camera adds a track and leaves the old count standing.
    const counts = Object.values(record(entry)).flatMap((track) => {
      const { _type, _decodeFrames } = record(track);
      return _type === "video" && typeof _decodeFrames === "number" ? [_decodeFrames] : [];
    });
    if (typeof measuredAt !== "number" || counts.length === 0) continue;
    samples[streamID] = { pictures: counts.reduce((sum, n) => sum + n, 0), measuredAt };
  }
  return samples;
}

function nextLink(prev: Link | undefined, sample: LinkSample, now: number): Link {
  if (!prev) return { ...sample, flowedAt: null, silent: false, lost: false };
  if (sample.measuredAt <= prev.measuredAt) return prev;
  // A reconnected stream starts counting again.
  const fresh = sample.pictures < prev.pictures ? sample.pictures : sample.pictures - prev.pictures;
  if (fresh === 0) return { ...prev, ...sample, silent: true };
  return { ...sample, flowedAt: Math.min(now, sample.measuredAt), silent: false, lost: false };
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
    if (cameraOff.has(id)) {
      if (sample) next[id] = { ...link, flowedAt: null, silent: false, lost: false };
      continue;
    }
    // Still connected, like a page in the background: they keep their seat.
    if (!sample && quietFor >= LOST_HOLD_MS) continue;
    next[id] = { ...link, lost: link.lost || (link.silent && quietFor >= LOST_AFTER_MS) };
  }
  return next;
}

/** Lost streams, with the moment their last picture came in. */
export function lostSince(links: LinkMap): Record<string, number> {
  return Object.fromEntries(
    Object.entries(links).flatMap(([id, link]) =>
      link.lost && link.flowedAt !== null ? [[id, link.flowedAt]] : [],
    ),
  );
}

/**
 * Dropped streams whose owner is already back under the same name: every scan
 * or reload is a new guest, and VDO keeps the old one around for a while.
 */
export function replacedStreams(
  peers: ReadonlyArray<{ streamID?: string; label?: string }>,
  lost: Readonly<Record<string, number>>,
): ReadonlySet<string> {
  const nameOf = (p: { label?: string }) => p.label?.trim().toLowerCase() ?? "";
  const isLost = (p: { streamID?: string }) => p.streamID !== undefined && p.streamID in lost;
  const live = new Set(peers.filter((p) => p.streamID && !isLost(p)).map(nameOf));
  return new Set(
    peers.flatMap((p) =>
      p.streamID && isLost(p) && nameOf(p) && live.has(nameOf(p)) ? [p.streamID] : [],
    ),
  );
}
