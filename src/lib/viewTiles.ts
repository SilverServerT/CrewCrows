import { config } from "../config";
import { VIDEO_CAM_CAP } from "./mediaCaps";
import { LOST_HOLD_MS, replacedStreams } from "./linkHealth";
import { isScreenShareLabel } from "./vdo";

/**
 * Per-peer VDO view-link tiles (opt-in `tiles` layout preset).
 *
 * The existing hidden group guest stays the sole audio/chat/publish
 * transport; tiles are muted `&view=` iframes laid out by the parent
 * CSS grid over the crow backdrop. Slot lifecycle (owner semantics):
 *
 * - peer video on  -> tile iframe mounted in their slot (live video)
 * - peer cam off (still in the channel) -> slot retained, tile
 *   unmounted so the crow backdrop band shows through
 * - peer leaves -> slot vacates after a short grace window, later
 *   slots compact up; a later rejoin appends at the end
 * - max VIDEO_CAM_CAP (4) video slots; further video publishers are
 *   audio-only here (no tile) until a slot frees up
 *
 * StreamIDs rotate when a peer's guest iframe reloads (cam/mic
 * toggles reload the join URL), so continuity across a reload is
 * matched by display label: a vanished slot whose label reappears on
 * a new streamID within the grace window keeps its position with the
 * new streamID. A peer who truly leaves and rejoins after the grace
 * window has expired starts over at the end, per the semantics above.
 */

/** Max simultaneous video tile slots (the existing camera cap). */
export const TILE_SLOT_CAP = VIDEO_CAM_CAP;

/**
 * How long an absent peer's slot is retained before it vacates.
 * Covers the guest-reload gap on a cam toggle (page reload + rejoin)
 * while still compacting promptly after a real leave.
 */
export const TILE_ABSENT_GRACE_MS = 6000;

export type TileSlot = {
  streamID: string;
  label?: string;
  isSelf: boolean;
  /** Last known video presence from the stage, director or local camera toggle. */
  videoOn: boolean;
  /** Peer currently present in the channel (vs. absent/reloading). */
  present: boolean;
  /** Last time the peer was seen present (grace-window bookkeeping). */
  lastSeenAt: number;
  /** Their connection dropped: when their last picture came in. */
  lostAt?: number;
};

/** A camera picture that froze because its owner's connection dropped. */
export function isLostSlot(slot: TileSlot): slot is TileSlot & { lostAt: number } {
  return (
    slot.lostAt !== undefined &&
    slot.videoOn &&
    !slot.isSelf &&
    !isScreenShareLabel(slot.label)
  );
}

/** When an absent person's seat is given up. */
export function slotVacateAt(slot: TileSlot): number {
  return isLostSlot(slot)
    ? slot.lostAt + LOST_HOLD_MS
    : slot.lastSeenAt + TILE_ABSENT_GRACE_MS;
}

export type TilePeerInput = {
  streamID: string;
  label?: string;
};

/**
 * Limits for our `viewonly` pages (kbps, percent). Such a page ignores the
 * room budget, so without its own `videobitrate` it gets the sender's maximum.
 */
const TILE_KBPS = "400";
const SCREEN_PREVIEW_KBPS = "600";
const SCREEN_PREVIEW_SCALE = "30";

/**
 * Proven per-peer tile URL (viewlinks spike, 2026-12-22): the room +
 * `viewonly` form is mandatory for room publishers, `volume=0` +
 * `videoonly` keeps the tile silent (the group guest is the only
 * audio path), and `scale=60` pins the receive decode size.
 * A shared screen gets a large tile, so it keeps the sender's full bitrate.
 */
export function buildTileUrl(opts: {
  room?: string;
  password?: string;
  streamID: string;
  /** Required, so a caller cannot forget that this may be a screen. */
  label: string | undefined;
}): string {
  const url = new URL(config.vdoOrigin + "/");
  url.searchParams.set("room", opts.room ?? config.vdoRoom);
  url.searchParams.set("view", opts.streamID);
  url.searchParams.set("password", opts.password ?? config.vdoPassword);
  url.searchParams.set("viewonly", "");
  url.searchParams.set("cleanoutput", "");
  url.searchParams.set("showlabels", "");
  url.searchParams.set("volume", "0");
  url.searchParams.set("videoonly", "");
  url.searchParams.set("scale", "60");
  if (!isScreenShareLabel(opts.label)) {
    url.searchParams.set("videobitrate", TILE_KBPS);
  }
  // No embedded peer websites or file offers in a view tile (short
  // aliases of noiframe/nofileshare; saves URL characters).
  url.searchParams.set("nif", "");
  url.searchParams.set("nofiles", "");
  return url.toString();
}

/**
 * Silent view URL for the dedicated screenshare feed: no labels, no audio.
 * The small chat preview sets `preview` for a reduced size and bitrate; the
 * pop-out screen window leaves it out and gets the full picture.
 */
export function buildScreenFeedUrl(opts: {
  room?: string;
  password?: string;
  streamID: string;
  preview?: boolean;
}): string {
  const url = new URL(config.vdoOrigin + "/");
  url.searchParams.set("room", opts.room ?? config.vdoRoom);
  url.searchParams.set("view", opts.streamID);
  url.searchParams.set("password", opts.password ?? config.vdoPassword);
  url.searchParams.set("viewonly", "");
  url.searchParams.set("cleanoutput", "");
  url.searchParams.set("volume", "0");
  url.searchParams.set("videoonly", "");
  if (opts.preview) {
    url.searchParams.set("scale", SCREEN_PREVIEW_SCALE);
    url.searchParams.set("videobitrate", SCREEN_PREVIEW_KBPS);
  }
  // No embedded peer websites or file offers in a screen feed.
  url.searchParams.set("nif", "");
  url.searchParams.set("nofiles", "");
  return url.toString();
}

/** A tile iframe mounts only while the peer is present with video on. */
export function tileShouldMount(slot: TileSlot): boolean {
  return slot.videoOn && slot.present;
}

/**
 * VDO positions are percentages. A muted camera keeps its row. No custom
 * text overlay/number badge: VDO's native `.video-label` renders the
 * speaker's display name (styled into a pill by CAMERA_STACK_CSS).
 */
export function stackLayout(slots: TileSlot[]) {
  if (!slots.length) return false;
  // The four bands in cam-slots.webp are spaced 505px apart on a 1020x2040 image.
  return Object.fromEntries(
    slots.map((slot, index) => [
      slot.streamID,
      {
        x: 2, y: 1.2 + index * 24.7, w: 96, h: 23.8, margin: 0, cover: true,
      },
    ]),
  );
}

function hasVideoFlag(
  videoByStream: Record<string, boolean> | null,
  streamID: string,
): boolean {
  return (
    videoByStream !== null &&
    Object.prototype.hasOwnProperty.call(videoByStream, streamID)
  );
}

/**
 * Reconcile the ordered slot list against the currently visible peers.
 * Pure: `now` is injected so the grace window is testable. Existing
 * slots keep their order; new video peers append in peer order (the
 * tracker's first-seen order) up to TILE_SLOT_CAP.
 */
export function reconcileTileSlots(
  prev: TileSlot[],
  opts: {
    peers: TilePeerInput[];
    /** Director per-stream video presence, or null before first report. */
    videoByStream: Record<string, boolean> | null;
    /** Learned self streamID (peer entry / loudness), or null if unknown. */
    selfStreamID: string | null;
    selfLabel: string;
    /**
     * Self video state from AppShell's camEnabled (the director self
     * flag can stay true while the local cam is off).
     */
    selfVideoOn: boolean;
    /** Dropped streams, from `lostSince`. */
    lostSince?: Record<string, number>;
    now: number;
  },
): TileSlot[] {
  const { now, videoByStream } = opts;
  const lost = opts.lostSince ?? {};
  const seen = new Set<string>();
  // Someone who joined again takes over from their own dropped page, also
  // when VDO no longer reports the old one.
  const replaced = replacedStreams(
    [...prev.filter((s) => !s.isSelf && !opts.peers.some((p) => p.streamID === s.streamID)), ...opts.peers]
      .filter((p) => p.label !== opts.selfLabel),
    lost,
  );
  const presentPeers: TilePeerInput[] = [];
  for (const p of opts.peers) {
    if (!p.streamID || p.label === "CrewPresence") continue;
    if (replaced.has(p.streamID)) continue;
    if (seen.has(p.streamID)) continue;
    seen.add(p.streamID);
    presentPeers.push(p);
  }
  const presentIds = new Set(presentPeers.map((p) => p.streamID));

  // Resolve the self streamID: the learned ID when it is currently a
  // visible peer, else the peer entry carrying our display name
  // (last match wins — a reload overlap shows old + new briefly), else
  // the learned ID alone (loudness may know it before peers do).
  let selfIdFromPeers: string | undefined;
  for (const p of presentPeers) {
    if (p.label === opts.selfLabel) selfIdFromPeers = p.streamID;
  }
  // The learned ID comes from sound levels and can be someone who is not listed
  // yet. Two seats with one stream would leave an empty strip on the stage.
  const isSomeoneElse = [...presentPeers, ...prev.filter((s) => !s.isSelf)].some(
    (p) => p.streamID === opts.selfStreamID && p.label && p.label !== opts.selfLabel,
  );
  const learnedID = isSomeoneElse ? undefined : opts.selfStreamID;
  const selfStreamID =
    learnedID && presentIds.has(learnedID)
      ? learnedID
      : (selfIdFromPeers ?? learnedID ?? undefined);

  const slots = prev.map((s) => ({ ...s }));

  // Self continuity: our streamID rotates on every guest reload, but
  // the self seat never moves — update in place.
  if (selfStreamID) {
    const selfSlot = slots.find((s) => s.isSelf);
    if (selfSlot) selfSlot.streamID = selfStreamID;
  }

  // Remote continuity across a guest reload: a slot whose streamID
  // vanished but whose label reappeared on a fresh streamID within
  // the grace window keeps its position under the new streamID. The
  // new stream starts with video unknown (treated as off until the
  // director confirms it) so a cam-off reload does not flash a blank
  // tile over the crow band.
  const claimed = new Set(slots.map((s) => s.streamID));
  const rotatedTo = new Set<string>();
  for (const slot of slots) {
    if (slot.isSelf || presentIds.has(slot.streamID) || !slot.label) continue;
    const candidates = presentPeers.filter(
      (p) =>
        p.label === slot.label &&
        !claimed.has(p.streamID) &&
        p.streamID !== selfStreamID,
    );
    if (candidates.length === 1) {
      slot.streamID = candidates[0]!.streamID;
      claimed.add(slot.streamID);
      rotatedTo.add(slot.streamID);
    }
  }

  const result: TileSlot[] = [];
  for (const slot of slots) {
    if (replaced.has(slot.streamID)) continue;
    const peer = presentPeers.find((p) => p.streamID === slot.streamID);
    const isPresent =
      Boolean(peer) ||
      (slot.isSelf && selfStreamID !== undefined && slot.streamID === selfStreamID);
    if (peer?.label) slot.label = peer.label;
    const lostAt = slot.isSelf ? undefined : opts.lostSince?.[slot.streamID];
    if (lostAt === undefined) delete slot.lostAt;
    else slot.lostAt = lostAt;
    if (slot.isSelf) {
      slot.videoOn = opts.selfVideoOn;
    } else if (lostAt !== undefined) {
      // VDO drops the video track first: keep what we knew before that.
    } else if (hasVideoFlag(videoByStream, slot.streamID)) {
      slot.videoOn = videoByStream![slot.streamID]!;
    } else if (rotatedTo.has(slot.streamID)) {
      slot.videoOn = false;
    }
    slot.present = isPresent;
    if (isPresent) slot.lastSeenAt = now;
    // Absent remote slots vacate once the grace window expires; the
    // self seat is exempt (AppShell clears the registry on leave).
    if (!isPresent && !slot.isSelf && now > slotVacateAt(slot)) {
      continue;
    }
    result.push(slot);
  }

  // Append the self seat the first time we publish video (symmetric
  // with remotes: slots are video seats, capped at TILE_SLOT_CAP).
  if (
    selfStreamID &&
    opts.selfVideoOn &&
    !result.some((s) => s.isSelf) &&
    result.length < TILE_SLOT_CAP
  ) {
    result.push({
      streamID: selfStreamID,
      label: opts.selfLabel,
      isSelf: true,
      videoOn: true,
      present: true,
      lastSeenAt: now,
    });
  }

  // Append newly-visible remote video peers in first-seen (peer-list)
  // order. Audio-only peers (videoVisible false or not yet reported)
  // get no slot — exactly as the mixer gives them no tile today.
  for (const peer of presentPeers) {
    if (result.length >= TILE_SLOT_CAP) break;
    if (peer.streamID === selfStreamID) continue;
    if (result.some((s) => s.streamID === peer.streamID)) continue;
    if (!hasVideoFlag(videoByStream, peer.streamID)) continue;
    if (!videoByStream![peer.streamID]) continue;
    result.push({
      streamID: peer.streamID,
      label: peer.label,
      isSelf: false,
      videoOn: true,
      present: true,
      lastSeenAt: now,
    });
  }

  return result;
}
