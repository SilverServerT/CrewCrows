// Reads who and what is in each room from the presence director's getDetails reply.

import { isScreenShareLabel, isAgentGuest } from "./vdoLabels";

function detailLabel(detail: object): string {
  const label = (detail as { label?: unknown }).label;
  return typeof label === "string" ? label.trim().toLowerCase() : "";
}

function isAgentGuestDetail(streamID: string, detail: object): boolean {
  return isAgentGuest(streamID, detailLabel(detail));
}

/**
 * Groups that currently contain legacy AI agent guests → their labels
 * (for the room-list AI marker). People counts below exclude them.
 */
export function parsePresenceAgentGroups(
  details: Record<string, unknown>,
): Record<string, string[]> {
  const groupsOut: Record<string, string[]> = {};
  for (const [streamID, detail] of Object.entries(details)) {
    if (streamID === "cib" || !detail || typeof detail !== "object") continue;
    if (!isAgentGuestDetail(streamID, detail)) continue;
    const groups = (detail as { group?: unknown }).group;
    if (!Array.isArray(groups)) continue;
    const label = detailLabel(detail) || streamID;
    for (const g of groups) {
      if (typeof g !== "string" || !g) continue;
      const list = groupsOut[g] ?? (groupsOut[g] = []);
      if (!list.includes(label)) list.push(label);
    }
  }
  return groupsOut;
}

function detailMisc(detail: object): Record<string, unknown> | null {
  const misc = (detail as { miscellaneous?: unknown }).miscellaneous;
  return misc && typeof misc === "object" && !Array.isArray(misc)
    ? (misc as Record<string, unknown>)
    : null;
}

/** Dedicated second-guest screen stream (screen-suffixed label / split feed). */
function isDedicatedScreenDetail(streamID: string, detail: object): boolean {
  if (isScreenShareLabel(detailLabel(detail))) return true;
  return /:s$/i.test(streamID);
}

/** Any screen share stream (dedicated guest or legacy main-guest screen). */
function isScreenStreamDetail(streamID: string, detail: object): boolean {
  if (isDedicatedScreenDetail(streamID, detail)) return true;
  const rec = detail as {
    screenShareState?: unknown;
    screenshare_url?: unknown;
  };
  const misc = detailMisc(detail);
  return (
    rec.screenShareState === true ||
    rec.screenshare_url === true ||
    misc?.screenShareState === true ||
    misc?.screenshare_url === true
  );
}

export type PresenceScreenStream = {
  label?: string;
  /** Active screen publishing flag from VDO (`screenShareState`). */
  active: boolean;
  /** Joined in screenshare URL mode (`screenshare_url`). */
  screenshareUrl: boolean;
  /** Director reports a visible video track (`videoVisible`). */
  videoVisible: boolean;
  groups: string[];
};

/**
 * A screen stream counts as active only with a real publishing signal:
 * VDO's active flag, or a screenshare/dedicated screen guest that also has
 * a visible video track. A stale screen-suffixed guest with no video must
 * not render a dead preview.
 */
export function isScreenStreamActive(stream: PresenceScreenStream): boolean {
  return (
    stream.active ||
    ((stream.screenshareUrl || isScreenShareLabel(stream.label)) &&
      stream.videoVisible)
  );
}

/**
 * Legacy main-guest screen shares live in the channel's own group with
 * screenshare flags (not a dedicated `(screen)` second guest). Sibling
 * `channel:screen` guests deliberately do not trigger the stage backdrop
 * suppression.
 */
export function isLegacyScreenShareInGroup(
  streams: Record<string, PresenceScreenStream>,
  channelId: string,
): boolean {
  return Object.entries(streams).some(
    ([id, stream]) =>
      !isScreenShareLabel(stream.label) &&
      !/:s$/i.test(id) &&
      stream.groups.includes(channelId) &&
      (stream.active || stream.screenshareUrl),
  );
}

/** Screen-share streams currently in each group (for backdrop/cancel/tiles). */
export function parsePresenceScreenStreams(
  details: Record<string, unknown>,
): Record<string, PresenceScreenStream> {
  const out: Record<string, PresenceScreenStream> = {};
  for (const [streamID, detail] of Object.entries(details)) {
    if (streamID === "cib" || !detail || typeof detail !== "object") continue;
    if (isAgentGuestDetail(streamID, detail)) continue;
    if (!isScreenStreamDetail(streamID, detail)) continue;
    const rec = detail as {
      screenShareState?: unknown;
      screenshare_url?: unknown;
      group?: unknown;
      label?: unknown;
    };
    const misc = detailMisc(detail);
    const active =
      rec.screenShareState === true || misc?.screenShareState === true;
    const screenshareUrl =
      rec.screenshare_url === true || misc?.screenshare_url === true;
    const videoVisible =
      (detail as { videoVisible?: unknown }).videoVisible === true;
    const groups = Array.isArray(rec.group)
      ? rec.group.filter(
          (g): g is string => typeof g === "string" && g.length > 0,
        )
      : [];
    const label =
      typeof rec.label === "string" && rec.label.trim()
        ? rec.label.trim()
        : undefined;
    out[streamID] = {
      ...(label ? { label } : {}),
      active,
      screenshareUrl,
      videoVisible,
      groups,
    };
  }
  return out;
}

export type PresenceStreamGroups = {
  byStream: Record<string, string[]>;
  /** Lowercased display label → groups (fallback when streamID unseen). */
  byLabel: Record<string, string[]>;
};

/**
 * Map streamID/label → groups from a getDetails reply. VDO peer events
 * are room-wide (a guest in another channel still signals), so the UI
 * filters peers by these groups to only show current-channel members.
 */
export function parsePresenceStreamGroups(
  details: Record<string, unknown>,
): PresenceStreamGroups {
  const byStream: Record<string, string[]> = {};
  const byLabel: Record<string, string[]> = {};
  for (const [streamID, detail] of Object.entries(details)) {
    if (streamID === "cib" || !detail || typeof detail !== "object") continue;
    if (isAgentGuestDetail(streamID, detail)) continue;
    const groups = (detail as { group?: unknown }).group;
    if (!Array.isArray(groups)) continue;
    const valid = groups.filter(
      (g): g is string => typeof g === "string" && g.length > 0,
    );
    if (valid.length === 0) continue;
    byStream[streamID] = valid;
    const label = (detail as { label?: unknown }).label;
    if (typeof label === "string" && label.trim()) {
      byLabel[label.trim().toLowerCase()] = valid;
    }
  }
  return { byStream, byLabel };
}

/** Count streams per group from a getDetails reply object. */
export function parsePresenceCounts(
  details: Record<string, unknown>,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [streamID, detail] of Object.entries(details)) {
    if (streamID === "cib" || !detail || typeof detail !== "object") continue;
    if (isAgentGuestDetail(streamID, detail)) continue;
    // Dedicated screen guests are not people; a legacy main guest sharing
    // its screen stays counted once via its own stream.
    if (isDedicatedScreenDetail(streamID, detail)) continue;
    const groups = (detail as { group?: unknown }).group;
    if (!Array.isArray(groups)) continue;
    for (const g of groups) {
      // Dedicated screen guests join a sibling `<channel>:screen` group;
      // it is not a room channel and must never surface as occupancy.
      if (typeof g === "string" && g && !g.endsWith(":screen")) {
        counts[g] = (counts[g] ?? 0) + 1;
      }
    }
  }
  return counts;
}

/**
 * A live picture in a director reply. Audio-only guests report
 * `videoVisible: true` with `videoMuted: true`.
 */
function hasLiveVideo(detail: object): boolean {
  const d = detail as { videoVisible?: unknown; videoMuted?: unknown };
  return d.videoVisible === true && d.videoMuted !== true;
}

/**
 * Per-group count of streams with a visible video track (director
 * `videoVisible`, not `videoMuted`). Used for the camera cap so audio-only seats don't
 * consume camera slots (see mediaCaps). Streams in multiple groups
 * count once per group, like parsePresenceCounts.
 */
export function parsePresenceVideoCounts(
  details: Record<string, unknown>,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [streamID, detail] of Object.entries(details)) {
    if (streamID === "cib" || !detail || typeof detail !== "object") continue;
    if (isAgentGuestDetail(streamID, detail)) continue;
    if (!hasLiveVideo(detail)) continue;
    const groups = (detail as { group?: unknown }).group;
    if (!Array.isArray(groups)) continue;
    for (const g of groups) {
      if (typeof g === "string" && g) counts[g] = (counts[g] ?? 0) + 1;
    }
  }
  return counts;
}

/**
 * Per-group count of visible *cameras* (director `videoVisible`), excluding
 * screen-share streams (dedicated second guests and legacy main-guest
 * screen shares) so a shared screen never consumes a 4-camera slot.
 */
export function parsePresenceCameraVideoCounts(
  details: Record<string, unknown>,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [streamID, detail] of Object.entries(details)) {
    if (streamID === "cib" || !detail || typeof detail !== "object") continue;
    if (isAgentGuestDetail(streamID, detail)) continue;
    if (isScreenStreamDetail(streamID, detail)) continue;
    if (!hasLiveVideo(detail)) continue;
    const groups = (detail as { group?: unknown }).group;
    if (!Array.isArray(groups)) continue;
    for (const g of groups) {
      if (typeof g === "string" && g) counts[g] = (counts[g] ?? 0) + 1;
    }
  }
  return counts;
}

/**
 * Per-stream video presence from a getDetails reply: streamID ->
 * visible and not video-muted. Unlike the per-group counts above this
 * keeps every stream (group filtering is the caller's job via
 * parsePresenceStreamGroups). Source of truth for remote tile
 * on/off in the `tiles` layout (see src/lib/viewTiles.ts); the self
 * stream's flag can lie while a disabled preview track lingers, so
 * AppShell uses camEnabled for the self slot instead.
 */
export function parsePresenceStreamVideo(
  details: Record<string, unknown>,
): Record<string, boolean> {
  const video: Record<string, boolean> = {};
  for (const [streamID, detail] of Object.entries(details)) {
    if (streamID === "cib" || !detail || typeof detail !== "object") continue;
    if (isAgentGuestDetail(streamID, detail)) continue;
    video[streamID] = hasLiveVideo(detail);
  }
  return video;
}
