import type { Channel } from "../config";

/**
 * Per-channel media caps (owner-locked design, see docs/TECHNICAL.md §17):
 * VDO groups are independent meshes, so caps are per channel, not
 * per crew/room. Enforcement is publish-time in AppShell: enabling
 * cam/mic is gated through `decideMediaPublish` before the iframe URL
 * rebuilds with the device on.
 *
 * Signal honesty: the only count available is the presence director's
 * per-group stream count (`roomCounts`). It counts *streams*, not
 * camera publishers specifically — an audio-only guest (including a
 * bot) occupies a stream just like a cam publisher. The cap decision
 * therefore treats every other stream as a potential camera seat:
 * conservative, and it may block a camera when some seats are actually
 * audio-only. There is no per-peer camera flag in the bridge/presence
 * APIs (TECHNICAL §7/§16), so this approximation is documented rather
 * than faked into precision. When the count is unknown (director has
 * not reported yet) the decision fails open.
 */

/** Max active cameras per video channel. */
export const VIDEO_CAM_CAP = 4;
/** Hard bound on total publishers (audio + video) per video channel. */
export const VIDEO_PUBLISHER_HARD_CAP = 6;
/** Camera warn/block threshold in voice channels. */
export const VOICE_CAM_CAP = 12;
/** Hard bound on total publishers per voice channel. */
export const VOICE_PUBLISHER_HARD_CAP = 24;

export type MediaCapReason =
  | "ok"
  | "unknown-count"
  | "idle"
  | "video-cam-cap"
  | "video-publisher-cap"
  | "voice-cam-cap"
  | "voice-publisher-cap";

export type MediaPublishDecision = {
  allowCam: boolean;
  allowMic: boolean;
  reason: MediaCapReason;
  /** Raw presence count as supplied (null when unknown). */
  presenceCount: number | null;
  /** Estimated other publishers (presence minus self), null if unknown. */
  others: number | null;
};

export function decideMediaPublish(opts: {
  mode: Channel["mode"];
  presenceCount: number | null | undefined;
  /** True when this client already holds a stream (mic and/or cam on). */
  selfPublishing?: boolean;
}): MediaPublishDecision {
  const { mode } = opts;
  if (mode === "idle") {
    return {
      allowCam: false,
      allowMic: false,
      reason: "idle",
      presenceCount: normalizeCount(opts.presenceCount),
      others: null,
    };
  }

  const presenceCount = normalizeCount(opts.presenceCount);
  if (presenceCount === null) {
    return {
      allowCam: true,
      allowMic: true,
      reason: "unknown-count",
      presenceCount: null,
      others: null,
    };
  }

  // The director's presence count always includes our own guest stream
  // once joined (even cam/mic-off: the push guest still enumerates) —
  // rig-verified: a 4th peer was cap-blocked with only 3 real cameras
  // publishing because it counted itself. Exclude self unconditionally;
  // `selfPublishing` now only matters for the mic hard-cap bypass below.
  const others = Math.max(0, presenceCount - 1);

  if (mode === "video") {
    const allowCam = others < VIDEO_CAM_CAP;
    // Enabling the mic when we already hold a stream adds no publisher.
    const allowMic = Boolean(opts.selfPublishing) || others < VIDEO_PUBLISHER_HARD_CAP;
    return {
      allowCam,
      allowMic,
      reason: !allowCam
        ? "video-cam-cap"
        : !allowMic
          ? "video-publisher-cap"
          : "ok",
      presenceCount,
      others,
    };
  }

  // voice — and code channels explicitly: `code` is a voice-grade
  // transport (chat/presence/preview), so the generous voice caps apply
  // rather than the tight video caps.
  const allowCam = others < VOICE_CAM_CAP;
  const allowMic = Boolean(opts.selfPublishing) || others < VOICE_PUBLISHER_HARD_CAP;
  return {
    allowCam,
    allowMic,
    reason: !allowCam
      ? "voice-cam-cap"
      : !allowMic
        ? "voice-publisher-cap"
        : "ok",
    presenceCount,
    others,
  };
}

function normalizeCount(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}
