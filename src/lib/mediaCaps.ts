import type { Channel } from "../config";

/**
 * Per-channel media caps (owner-locked design, see docs/TECHNICAL.md §17):
 * VDO groups are independent meshes, so caps are per channel, not
 * per crew/room. Enforcement is publish-time in AppShell: enabling
 * cam/mic is gated through `decideMediaPublish` before the iframe URL
 * rebuilds with the device on.
 *
 * Signal honesty: the presence director reports per-group stream
 * counts (`roomCounts`) and per-stream `videoVisible` flags. When the
 * caller supplies `otherVideoCount` (streams with visible video, self
 * excluded), the camera cap counts actual cameras, so an audio-only
 * seat does not consume a camera slot. Without it (or before the
 * director first reports video state), every other stream is treated
 * as a potential camera seat — conservative, and it may block a
 * camera when some seats are actually audio-only. When the presence
 * count is unknown (director has not reported yet) the decision
 * fails open.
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
  /** Other publishers with visible video, null if unknown. */
  otherVideoCount: number | null;
};

export function decideMediaPublish(opts: {
  mode: Channel["mode"];
  presenceCount: number | null | undefined;
  /** Other publishers with visible video (self excluded by caller). */
  otherVideoCount?: number | null;
  /** True when this client already holds a stream (mic and/or cam on). */
  selfPublishing?: boolean;
  /**
   * Whether `presenceCount` already includes this client's guest stream.
   * Defaults true (post-join director counts). Join-time decisions before
   * our guest joins the target group must pass false.
   */
  selfIncluded?: boolean;
}): MediaPublishDecision {
  const { mode } = opts;
  const otherVideoCount = normalizeCount(opts.otherVideoCount);
  if (mode === "idle") {
    return {
      allowCam: false,
      allowMic: false,
      reason: "idle",
      presenceCount: normalizeCount(opts.presenceCount),
      others: null,
      otherVideoCount,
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
      otherVideoCount,
    };
  }

  // The director's presence count always includes our own guest stream
  // once joined (even cam/mic-off: the push guest still enumerates) —
  // rig-verified: a 4th peer was cap-blocked with only 3 real cameras
  // publishing because it counted itself. Exclude self unconditionally;
  // `selfPublishing` now only matters for the mic hard-cap bypass below.
  const others = Math.max(
    0,
    presenceCount - (opts.selfIncluded === false ? 0 : 1),
  );

  if (mode === "video") {
    const allowCam =
      otherVideoCount !== null
        ? otherVideoCount < VIDEO_CAM_CAP
        : others < VIDEO_CAM_CAP;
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
      otherVideoCount,
    };
  }

  // voice — and code channels explicitly: `code` is a voice-grade
  // transport (chat/presence/preview), so the generous voice caps apply
  // rather than the tight video caps.
  const allowCam =
    otherVideoCount !== null
      ? otherVideoCount < VOICE_CAM_CAP
      : others < VOICE_CAM_CAP;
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
    otherVideoCount,
  };
}

function normalizeCount(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

/** Notice when the user turns the mic or camera on and the cap refuses. */
export function mediaNoticeFor(reason: MediaCapReason): string {
  switch (reason) {
    case "video-cam-cap":
      return `${VIDEO_CAM_CAP}-camera limit — your camera stays off.`;
    case "video-publisher-cap":
      return `${VIDEO_PUBLISHER_HARD_CAP}-publisher limit reached — mic stays off.`;
    case "voice-cam-cap":
      return `${VOICE_CAM_CAP}-camera limit — your camera stays off.`;
    case "voice-publisher-cap":
      return `${VOICE_PUBLISHER_HARD_CAP}-publisher limit reached — mic stays off.`;
    default:
      return "Media limit reached — mic and camera stay off.";
  }
}

/** Notice after joining a full channel, or null. A join never turns media on. */
export function joinNoticeFor(reason: MediaCapReason): string | null {
  switch (reason) {
    case "video-cam-cap":
      return `${VIDEO_CAM_CAP}-camera limit — you joined without a camera and are muted.`;
    case "voice-cam-cap":
      return `${VOICE_CAM_CAP}-camera limit — you joined without a camera and are muted.`;
    case "video-publisher-cap":
    case "voice-publisher-cap":
      return mediaNoticeFor(reason);
    default:
      return null;
  }
}
