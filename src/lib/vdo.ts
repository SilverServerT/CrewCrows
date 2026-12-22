import { config, type Channel } from "../config";
import slot1 from "../assets/brand/slot-1.webp?inline";
import slot2 from "../assets/brand/slot-2.webp?inline";
import slot3 from "../assets/brand/slot-3.webp?inline";
import slot4 from "../assets/brand/slot-4.webp?inline";
import { accentPreset, backgroundVarsFor } from "./accent";
import {
  parseCrewLivePresence,
  type CrewLivePresence,
} from "./livePreview";
import {
  parseCrewAgentStatus,
  type CrewAgentStatus,
} from "./agentStatus";
import {
  parseCrewAgentJob,
  parseCrewAgentResult,
  type CrewAgentJob,
  type CrewAgentResult,
} from "./agentJobs";
import {
  parseCrewHotBuild,
  parseCrewHotViewing,
  type CrewHotBuild,
  type CrewHotViewing,
} from "./hotload";

export type AudioFilters = {
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGain: boolean;
  /** Aggressive ducking gate between speech (&noisegate). Off by default. */
  noiseGate: boolean;
  /** VDO WebAudio dynamics compressor (&compressor). Off by default. */
  compressor: boolean;
  /** VDO WebAudio limiter (&limiter). Off by default. */
  limiter: boolean;
  /** Disables the three above, stereo + 256 kbps (VDO `&proaudio`). */
  proAudio: boolean;
};

export const DEFAULT_AUDIO_FILTERS: AudioFilters = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGain: true,
  noiseGate: false,
  compressor: false,
  limiter: false,
  proAudio: false,
};

export type VdoChatMessage = {
  text: string;
  /** Sender display name when known (may be ""). */
  from: string;
  time: number;
  /** JPEG data URL when the message carries an image. */
  image?: string;
  imageName?: string;
};

export type BuildVdoUrlOptions = {
  displayName: string;
  channel: Channel;
  /** VDO room id; defaults to the build-configured room. */
  room?: string;
  /** VDO room password; defaults to the build-configured password. */
  password?: string;
  /** Selected microphone deviceId (inside VDO.Ninja). Omit for system default. */
  audioDevice?: string;
  /** Selected camera deviceId for video channels. Omit for system default. */
  videoDevice?: string;
  /** Publish microphone at all (default true). False = chat-only join. */
  micEnabled?: boolean;
  /** Publish camera in video channels (default true). False = chat-only join. */
  camEnabled?: boolean;
  /** Join the channel group immediately (default true). False = lobby/waiting. */
  groupJoin?: boolean;
  audioFilters?: AudioFilters;
  /** Publisher aspect ratio crop, e.g. "16:9" presets or a decimal string. */
  aspectRatio?: string;
  /** Crop/pan to keep the detected face framed (&autofacecrop). */
  faceCrop?: boolean;
  /** Accent preset id for the stage theme (default "green"). */
  accent?: string;
  /** Light stage background when true (default dark). */
  light?: boolean;
  /** Mixer layout preset id (see LAYOUT_PRESETS); app-side CSS grid. */
  layout?: string;
  /**
   * Join as a screen-share publisher (&screenshare autostart) instead of
   * the webcam autostart. Required because VDO's previewWebcam latches
   * its internal activatedStream flag with no reset, after which the
   * publishScreen iframe command silently no-ops (verified in VDO's
   * live lib.js during the CrewAiCrows share spike). Screenshare mode
   * publishes the display track from page load instead.
   */
  screenshare?: boolean;
  /** Capture-quality tier for this publisher (see VIDEO_QUALITIES). */
  quality?: VideoQualityId;
  /**
   * Receiver downscale percent (VDO &scale=). Omit = app default 60.
   * Pop-out stage passes 100 (omit param) so enlarged tiles use the
   * full received resolution instead of the stack's 60% downscale.
   */
  receiverScale?: number;
};

export type VdoDevice = {
  deviceId: string;
  kind: string;
  label: string;
};

/**
 * Crew theme injected into the VDO.Ninja iframe page via `&base64css=`
 * (parent-page CSS cannot cross into the cross-origin iframe). Targets
 * VDO's documented mixer classes: `.holder`, `.video-label`,
 * `video[data-speaking]`. Palette matches src/index.css.
 */
export const VDO_THEME_CSS = `
body{background:#14211c!important}
#main,.main,#videos,.videoContainer{background:#14211c!important}
#videos,#gridlayout{counter-reset:crew-tile}
.holder{position:relative;counter-increment:crew-tile;border-radius:14px;box-shadow:0 8px 24px #00000059;background:#0f1e18 url("${slot1}") center/cover no-repeat!important}
.container_holder_video:nth-child(4n+2) .holder{background-image:url("${slot2}")!important}
.container_holder_video:nth-child(4n+3) .holder{background-image:url("${slot3}")!important}
.container_holder_video:nth-child(4n+4) .holder{background-image:url("${slot4}")!important}
.holder>video{border:2px solid #3dba8c73!important;border-radius:14px;background:transparent!important}
.holder::after{content:"";position:absolute;inset:0;border-radius:14px;pointer-events:none;z-index:2;background:linear-gradient(180deg,transparent 55%,#0309077a)}
.holder::before{content:counter(crew-tile);position:absolute;top:8px;left:8px;z-index:6;min-width:22px;height:22px;padding:0 6px;display:grid;place-items:center;border-radius:999px;background:linear-gradient(135deg,#4fd39f,#2f9a74);color:#04120c;font-size:12px;font-weight:800;line-height:1;box-shadow:0 2px 8px #00000073}
.container_holder_video:nth-child(4n+2) .holder::before{background:linear-gradient(135deg,#7fb0ff,#4d84e8);color:#061224}
.container_holder_video:nth-child(4n+3) .holder::before{background:linear-gradient(135deg,#c39aff,#8b5ce8);color:#170b2e}
.container_holder_video:nth-child(4n+4) .holder::before{background:linear-gradient(135deg,#ffc46b,#e08a2e);color:#2b1602}
video[data-speaking="1"],video[data-speaking="2"]{outline:3px solid #3dba8c!important;outline-offset:-3px;box-shadow:0 0 0 2px #3dba8c59,0 0 20px #3dba8c80!important}
.video-label{z-index:5;background:linear-gradient(180deg,#182c24f0,#0e1a15f0)!important;color:#e8f2ed!important;border:1px solid #b4d2c629!important;border-radius:8px!important;padding:5px 10px!important;font-family:Fredoka,system-ui,-apple-system,'Segoe UI',sans-serif!important;font-weight:600}
.video-label>span:nth-child(2){color:#9bb5aa!important}
.video-label::before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;background:#3dba8c;margin-right:6px;vertical-align:1px}
.container_holder_video:nth-child(4n+2) .video-label::before{background:#4da3e8}
.container_holder_video:nth-child(4n+3) .video-label::before{background:#9b7bea}
.container_holder_video:nth-child(4n+4) .video-label::before{background:#e8a33d}
`.trim();

/**
 * Mixer layout presets, applied as CSS grid overrides on #gridlayout
 * in the injected theme (the app owns layout; VDO's &rows= is unused).
 */
export const LAYOUT_PRESETS = [
  { id: "stack", label: "Stack" },
  { id: "grid", label: "Grid 2\u00d72" },
  { id: "row", label: "Single row" },
  { id: "tiles", label: "Tiles" },
] as const;

export type LayoutPresetId = (typeof LAYOUT_PRESETS)[number]["id"];
export const DEFAULT_LAYOUT_PRESET: LayoutPresetId = "stack";
export const LAYOUT_PRESET_STORAGE_KEY = "crew.layoutPreset.v1";

export type LayoutStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

function layoutDefaultStorage(): LayoutStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Capture-quality tiers (publisher side). VDO's `quality` param is
 * inverted: 0 = up to 1080p, 1 = 720p, 2 = 360p (verified in live
 * lib.js). Bitrate caps per tier keep small-tile stacks cheap while
 * the 1080p tier gives pop-out/fullscreen tiles sharp source to
 * upscale from. Default 720p balanced, unchanged from pre-setting era.
 */
export const VIDEO_QUALITIES = [
  {
    id: "1080p",
    label: "1080p (high)",
    quality: "0",
    ovb: "2500",
    mvb: "3000",
    rbr: "2500",
    trb: "6000",
  },
  {
    id: "720p",
    label: "720p (balanced)",
    quality: "1",
    ovb: "1000",
    mvb: "1200",
    rbr: "1000",
    trb: "3000",
  },
  {
    id: "360p",
    label: "360p (low)",
    quality: "2",
    ovb: "500",
    mvb: "600",
    rbr: "500",
    trb: "1500",
  },
] as const;

export type VideoQualityId = (typeof VIDEO_QUALITIES)[number]["id"];
export const DEFAULT_VIDEO_QUALITY: VideoQualityId = "720p";
export const VIDEO_QUALITY_STORAGE_KEY = "crew.videoQuality.v1";

export function videoQualityPreset(
  id: string | undefined,
): (typeof VIDEO_QUALITIES)[number] {
  return (
    VIDEO_QUALITIES.find((q) => q.id === id) ??
    VIDEO_QUALITIES.find((q) => q.id === DEFAULT_VIDEO_QUALITY)!
  );
}

export function loadVideoQuality(
  storage: LayoutStorage | null = layoutDefaultStorage(),
): VideoQualityId {
  try {
    const raw = storage?.getItem(VIDEO_QUALITY_STORAGE_KEY);
    if (raw && VIDEO_QUALITIES.some((q) => q.id === raw)) {
      return raw as VideoQualityId;
    }
  } catch {
    // Fall through to default.
  }
  return DEFAULT_VIDEO_QUALITY;
}

export function saveVideoQuality(
  id: string,
  storage: LayoutStorage | null = layoutDefaultStorage(),
): void {
  if (!storage) return;
  try {
    const valid = VIDEO_QUALITIES.some((q) => q.id === id)
      ? (id as VideoQualityId)
      : DEFAULT_VIDEO_QUALITY;
    storage.setItem(VIDEO_QUALITY_STORAGE_KEY, valid);
  } catch {
    // Persistence is best-effort.
  }
}

export function loadLayoutPreset(
  storage: LayoutStorage | null = layoutDefaultStorage(),
): LayoutPresetId {
  try {
    const raw = storage?.getItem(LAYOUT_PRESET_STORAGE_KEY);
    if (raw && LAYOUT_PRESETS.some((p) => p.id === raw)) {
      return raw as LayoutPresetId;
    }
  } catch {
    // Fall through to default.
  }
  return DEFAULT_LAYOUT_PRESET;
}

export function saveLayoutPreset(
  id: string,
  storage: LayoutStorage | null = layoutDefaultStorage(),
): void {
  if (!storage) return;
  try {
    const valid = LAYOUT_PRESETS.some((p) => p.id === id)
      ? id
      : DEFAULT_LAYOUT_PRESET;
    storage.setItem(LAYOUT_PRESET_STORAGE_KEY, valid);
  } catch {
    // Persistence is best-effort.
  }
}

function layoutThemeCss(layoutId: string | undefined): string {
  const cols =
    layoutId === "grid"
      ? "repeat(2,minmax(0,1fr))"
      : layoutId === "row"
        ? "repeat(4,minmax(0,1fr))"
        : "minmax(0,1fr)";
  const isStack = layoutId !== "grid" && layoutId !== "row";
  return (
    `#gridlayout{display:grid!important;grid-template-columns:${cols}!important;` +
    `gap:10px!important;padding:10px;align-content:start;height:100%;overflow-y:auto}` +
    `.container_holder_video{position:relative!important;left:auto!important;top:auto!important;width:auto!important;height:auto!important}` +
    `.holder{position:relative!important;left:auto!important;top:auto!important;width:100%!important;height:auto!important;aspect-ratio:16/9}` +
    // Stack = 4 fixed crow slots: rows are ALWAYS exactly 1/4 of the
    // stage height, so a tile is one crow-slot tall even alone (never
    // stretched to fill) and exits leave an empty dark row with
    // survivors fixed. Holders full-width, cover-fit video.
    // (Transparent-guest crow-on-exit was tried: Electron paints the
    // iframe backdrop white here — reverted to opaque guest.)
    (isStack
      ? `#gridlayout{grid-template-rows:repeat(4,minmax(0,1fr));grid-auto-rows:minmax(0,1fr)}` +
        `.container_holder_video{height:100%!important}` +
        `.holder{height:100%!important;aspect-ratio:auto!important}` +
        `.holder video{width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;object-fit:cover!important}`
      : ``)
  );
}

/**
 * Full stage theme for a given accent/light combination. Shipped via
 * &base64css= (the only reliable way into the cross-origin iframe);
 * the four per-slot placeholder crows are 96px WebPs so the whole URL
 * stays well under nginx's ~8KB header limit (414 otherwise).
 */
export function buildVdoThemeCss(
  accentId = "green",
  light = false,
  layoutId?: string,
  hideSelfPreview = false,
): string {
  const p = accentPreset(accentId);
  let themed = VDO_THEME_CSS.replaceAll("rgba(61,186,140", `rgba(${p.rgb}`)
    .replaceAll("#4fd39f", p.light)
    .replaceAll("#2f9a74", p.strong)
    .replaceAll("#3dba8c", p.accent);
  // Dark guest background matches the premade crow-backdrop canvas
  // (#101814) exactly, so tile gaps/empty slots read as one continuous
  // frame with the backdrop behind/around the cameras. Light mode
  // keeps the token-derived background.
  const pageBg = light
    ? backgroundVarsFor(p, "light")["--bg-deep"]
    : "#101814";
  if (pageBg) themed = themed.replaceAll("#14211c", pageBg);
  // With the camera off, VDO still paints a black disabled self-preview
  // track over the tile; hide it so the slot placeholder crow shows.
  const selfPreviewCss = hideSelfPreview
    ? "#videosource{display:none!important}"
    : "";
  return themed + (layoutId ? layoutThemeCss(layoutId) : "") + selfPreviewCss;
}

function base64Encode(ascii: string): string {
  // Theme CSS is pure ASCII; btoa exists in browsers, Electron, and Node >= 16.
  return btoa(ascii);
}

export function buildVdoUrl(opts: BuildVdoUrlOptions): string {
  const url = new URL(config.vdoOrigin + "/");
  url.searchParams.set("room", opts.room ?? config.vdoRoom);
  url.searchParams.set("password", opts.password ?? config.vdoPassword);
  url.searchParams.set("label", opts.displayName);
  if (opts.groupJoin !== false) url.searchParams.set("group", opts.channel.id);
  // Boolean flags: empty value is enough for VDO.Ninja
  url.searchParams.set("groupmode", "");
  url.searchParams.set("cleanoutput", "");
  url.searchParams.set("autostart", "");
  url.searchParams.set("hidechat", "");
  // Right-size publish/receive for small tiles (docs: bitrate params):
  // capture tier per VIDEO_QUALITIES (default 720p30), per-feed outbound
  // target/caps, total receive budget split across visible feeds.
  // Receiver view resolution is FORCED FULL by default: no &scale=
  // param, so tiles render/decode the publisher's full frame (the CSS
  // compositor scales it to the tile box). Capture stays 720p — the
  // bandwidth saving comes from publisher-side tier/caps, not from
  // throwing away received pixels. receiverScale overrides if set.
  const qPreset = videoQualityPreset(opts.quality);
  url.searchParams.set("quality", qPreset.quality);
  url.searchParams.set("maxframerate", "30");
  url.searchParams.set("ovb", qPreset.ovb);
  url.searchParams.set("mvb", qPreset.mvb);
  url.searchParams.set("rbr", qPreset.rbr);
  url.searchParams.set("trb", qPreset.trb);
  if (opts.receiverScale !== undefined && opts.receiverScale !== 100) {
    url.searchParams.set("scale", String(Math.round(opts.receiverScale)));
  }
  url.searchParams.set("showlabels", "");
  // Whether this join publishes camera (mirrors the camOff logic below,
  // computed early so the theme can hide the black self-preview track).
  const camOff =
    opts.channel.mode === "idle" ||
    (opts.channel.mode === "voice"
      ? opts.camEnabled !== true
      : opts.camEnabled === false);
  // Theme travels via &base64css= — the only proven delivery into the
  // cross-origin iframe (preload/insertCSS/CDP do not reach OOPIFs).
  // Kept minimal on purpose: small theme + 96px slots, length-tested.
  url.searchParams.set(
    "base64css",
    base64Encode(
      buildVdoThemeCss(opts.accent, opts.light, opts.layout, camOff),
    ),
  );
  // Publisher-side video crop: aspect ratio crop and/or auto face crop.
  if (opts.aspectRatio) url.searchParams.set("aspectratio", opts.aspectRatio);
  if (opts.faceCrop) url.searchParams.set("autofacecrop", "");
  // Enable loudness (volume-level) event push for meter feedback.
  url.searchParams.set("getloudness", "");
  if (opts.audioDevice && opts.audioDevice !== "default") {
    url.searchParams.set("audiodevice", opts.audioDevice);
  }
  // Audio filters: VDO defaults are EC/NS/AGC on; =0 turns each off.
  // &proaudio overrides all three (and forces stereo/256 kbps).
  // Otherwise raise outbound audio bitrate from VDO's 32 kbps default
  // (&oab) so Opus compression artifacts don't compound source limits.
  // Bandwidth-tuned: video channels keep 128 kbps; voice/code/idle are
  // speech-first, where 64 kbps Opus is transparent and halves the
  // always-on audio cost per publisher.
  const filters = opts.audioFilters;
  if (filters?.proAudio) {
    url.searchParams.set("proaudio", "");
  } else {
    url.searchParams.set("oab", opts.channel.mode === "video" ? "128" : "64");
    if (filters) {
      if (!filters.echoCancellation) url.searchParams.set("echocancellation", "0");
      if (!filters.noiseSuppression) url.searchParams.set("denoise", "0");
      if (!filters.autoGain) url.searchParams.set("autogain", "0");
    }
  }
  if (filters) {
    if (filters.noiseGate) {
      url.searchParams.set("noisegate", "1");
      url.searchParams.set("noisegatesettings", "10,25,3000");
    }
    if (filters.compressor) url.searchParams.set("compressor", "");
    if (filters.limiter) url.searchParams.set("limiter", "");
  }
  // Restrict which origin receives VDO events. Skipped for opaque origins
  // (e.g. file:// in Electron), where VDO falls back to posting to the parent.
  if (
    typeof window !== "undefined" &&
    window.location.origin.startsWith("http")
  ) {
    url.searchParams.set("iframetarget", window.location.origin);
  }

  const micOn = opts.micEnabled !== false;
  if (opts.screenshare) {
    // Screen-share join: autostart publishes the display instead of the
    // webcam preview (see BuildVdoUrlOptions.screenshare). Empty value
    // keeps session.screenshare === true (picker flow, no auto-source).
    url.searchParams.set("screenshare", "");
    url.searchParams.set("push", "");
    if (!micOn) url.searchParams.set("audiodevice", "0");
  } else if (opts.channel.mode === "idle") {
    // Idle room: presence + chat only — publish autostart flags with both
    // devices disabled (audiodevice=0 overrides any mic selection above).
    url.searchParams.set("webcam", "");
    url.searchParams.set("push", "");
    url.searchParams.set("videodevice", "0");
    url.searchParams.set("audiodevice", "0");
  } else {
    url.searchParams.set("webcam", "");
    // Voice channels publish camera only when explicitly enabled
    // (Crew passes camEnabled=false on voice joins). The autostart
    // flags (webcam+push) are required either way, otherwise VDO waits
    // on its "Join Room with Microphone" pre-join screen forever;
    // videodevice=0 is what actually keeps the camera off.
    if (camOff) {
      // Chat-first join: camera off until the user enables it.
      url.searchParams.set("push", "");
      url.searchParams.set("videodevice", "0");
    } else if (opts.videoDevice) {
      url.searchParams.set("videodevice", opts.videoDevice);
    }
    if (!micOn) url.searchParams.set("audiodevice", "0");
  }

  return url.toString();
}

/**
 * Standalone vdo.ninja link for someone without the app: same room/group
 * and theme, but no iframe-only params (iframetarget) and no audiodevice
 * (deviceIds are per-machine — the recipient's default mic is used).
 * Carries the room password: treat like a password, DM only.
 */
export function buildStandaloneVdoLink(opts: {
  channel: Channel;
  room?: string;
  password?: string;
  accent?: string;
  light?: boolean;
  layout?: string;
  audioFilters?: AudioFilters;
  aspectRatio?: string;
  faceCrop?: boolean;
}): string {
  const url = new URL(
    buildVdoUrl({
      displayName: "Guest",
      accent: opts.accent,
      light: opts.light,
      layout: opts.layout,
      channel: opts.channel,
      room: opts.room,
      password: opts.password,
      audioFilters: opts.audioFilters,
      aspectRatio: opts.aspectRatio,
      faceCrop: opts.faceCrop,
    }),
  );
  url.searchParams.delete("audiodevice");
  url.searchParams.delete("iframetarget");
  return url.toString();
}

/**
 * Hidden director-observer URL for room presence counts. A director
 * receives getDetails with per-stream `group` fields for every guest in
 * the room (all Crew channels), which a normal group member cannot see.
 * `pauseinvisible` keeps the hidden director page from decoding media.
 */
export function buildPresenceUrl(opts?: { room?: string; password?: string }): string {
  const url = new URL(config.vdoOrigin + "/");
  url.searchParams.set("director", opts?.room ?? config.vdoRoom);
  url.searchParams.set("password", opts?.password ?? config.vdoPassword);
  url.searchParams.set("label", "CrewPresence");
  url.searchParams.set("cleanoutput", "");
  url.searchParams.set("autostart", "");
  url.searchParams.set("pauseinvisible", "");
  // Pin the room budget to the same value guest links use, so a
  // connected director can't drag everyone to the 500 kbps default.
  url.searchParams.set("trb", "3000");
  return url.toString();
}

/**
 * Known non-human guests that may still be connected to a room by the
 * legacy bridge/PC2 relay (CrowAi in ai-chat, Ollama in firstflight).
 * They are AI presence, not people: excluded from room people counts,
 * camera budgets, member lists and tile slots, and surfaced as AI
 * markers in the room list instead.
 */
export const AGENT_GUEST_LABELS: ReadonlySet<string> = new Set([
  "crowai",
  "ollama",
  "housecrow",
]);

function detailLabel(detail: object): string {
  const label = (detail as { label?: unknown }).label;
  return typeof label === "string" ? label.trim().toLowerCase() : "";
}

/** True when a director stream / VDO peer is a legacy AI agent guest. */
export function isAgentGuest(streamID?: string, label?: string): boolean {
  const id = (streamID ?? "").trim().toLowerCase();
  const name = (label ?? "").trim().toLowerCase();
  if (id && AGENT_GUEST_LABELS.has(id)) return true;
  if (name && AGENT_GUEST_LABELS.has(name)) return true;
  return false;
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
    const groups = (detail as { group?: unknown }).group;
    if (!Array.isArray(groups)) continue;
    for (const g of groups) {
      if (typeof g === "string" && g) counts[g] = (counts[g] ?? 0) + 1;
    }
  }
  return counts;
}

/**
 * Per-group count of streams with a visible video track (director
 * `videoVisible`). Used for the camera cap so audio-only seats don't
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
    if ((detail as { videoVisible?: unknown }).videoVisible !== true) continue;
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
 * `videoVisible === true`. Unlike the per-group counts above this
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
    video[streamID] = (detail as { videoVisible?: unknown }).videoVisible === true;
  }
  return video;
}

export type VdoPeer = {
  uuid: string;
  streamID?: string;
  label?: string;
  /** True once a view/push connection exists (vs. signaling placeholder). */
  connected: boolean;
};

type PeerState = {
  uuid: string;
  streamID?: string;
  label?: string;
  view: boolean;
  push: boolean;
};

export type VdoBridge = {
  send: (message: Record<string, unknown>) => void;
  setMicMuted: (muted: boolean) => void;
  toggleMic: () => void;
  setCamera: (enabled: boolean) => void;
  hangup: () => void;
  destroy: () => void;
};

export type VdoBridgeHandlers = {
  onPeers?: (peers: VdoPeer[]) => void;
  onJoinedRoom?: () => void;
  /** Per-stream loudness levels (streamID -> 0..1), from `getLoudness` push. */
  onLevels?: (levels: Record<string, number>) => void;
  /** Media device list (from `getDeviceList` replies), unfiltered. */
  onDevices?: (devices: VdoDevice[]) => void;
  /** Incoming chat message (native VDO chat or crew sendData pipe). */
  onChat?: (message: VdoChatMessage) => void;
  /** A peer started typing (crewTyping pipe message, sender display name). */
  onTyping?: (from: string) => void;
  /** A peer announced code-channel live presence (crewLivePresence pipe). */
  onLivePresence?: (presence: CrewLivePresence) => void;
  /** A peer's agent announced activity (crewAgentStatus pipe). */
  onAgentStatus?: (status: CrewAgentStatus) => void;
  /** A peer asked a shared agent to run a job (crewAgentJob pipe). */
  onAgentJob?: (job: CrewAgentJob) => void;
  /** A shared agent produced a job result (crewAgentResult pipe). */
  onAgentResult?: (result: CrewAgentResult) => void;
  /** A peer hotloaded a build (crewHotBuild pipe; identity only, no URL). */
  onHotBuild?: (build: CrewHotBuild) => void;
  /** A peer is viewing a builder's build (crewHotViewing pipe, display only). */
  onHotViewing?: (viewing: CrewHotViewing) => void;
};

export function parseChatLabel(label: unknown): string | undefined {
  if (typeof label !== "string") return undefined;
  const named = label.match(/chat_name[^>]*>([^<]+)</)?.[1];
  const plain = (named ?? label.replace(/<[^>]*>/g, ""))
    .replace(/:\s*$/, "")
    .trim();
  return plain || undefined;
}

/**
 * Turns raw VDO.Ninja iframe event payloads into peer/joined state.
 * Shared by the inline iframe bridge and the popped-out stage window
 * (where events arrive over IPC instead of a same-page iframe).
 */
export class VdoPeerTracker {
  private peers = new Map<string, PeerState>();
  private handlers: VdoBridgeHandlers;

  constructor(handlers: VdoBridgeHandlers = {}) {
    this.handlers = handlers;
  }

  handle(payload: Record<string, unknown>): void {
    // getDeviceList replies have no `action`: { deviceList: [...], cib }
    if (Array.isArray(payload.deviceList)) {
      const devices: VdoDevice[] = [];
      for (const entry of payload.deviceList) {
        if (!entry || typeof entry !== "object") continue;
        const e = entry as { deviceId?: unknown; kind?: unknown; label?: unknown };
        if (typeof e.deviceId !== "string") continue;
        devices.push({
          deviceId: e.deviceId,
          kind: typeof e.kind === "string" ? e.kind : "",
          label: typeof e.label === "string" ? e.label : "",
        });
      }
      if (devices.length > 0) this.handlers.onDevices?.(devices);
      return;
    }

    // Native VDO chat: { chat: { msg, label: "<b><span class='chat_name'>N</span>:</b> ", time }, gotChat: {...} }
    const chatRaw = (payload.chat ?? payload.gotChat) as
      | { msg?: unknown; label?: unknown; time?: unknown }
      | undefined;
    if (chatRaw && typeof chatRaw === "object" && typeof chatRaw.msg === "string" && chatRaw.msg) {
      this.handlers.onChat?.({
        text: chatRaw.msg,
        from: parseChatLabel(chatRaw.label) ?? "",
        time: typeof chatRaw.time === "number" ? chatRaw.time : Date.now(),
      });
      return;
    }

    // Crew chat over the sendData pipe: { dataReceived: { crewChat: { text, from } } }
    const received = payload.dataReceived as
      | {
          crewChat?: { text?: unknown; from?: unknown };
          crewChatImage?: { dataUrl?: unknown; from?: unknown; name?: unknown };
          crewTyping?: { from?: unknown };
          crewLivePresence?: unknown;
          crewAgentStatus?: unknown;
          crewAgentJob?: unknown;
          crewAgentResult?: unknown;
          crewHotBuild?: unknown;
          crewHotViewing?: unknown;
        }
      | undefined;
    if (received?.crewAgentJob !== undefined) {
      const job = parseCrewAgentJob(received.crewAgentJob);
      if (job) this.handlers.onAgentJob?.(job);
      return;
    }
    if (received?.crewAgentResult !== undefined) {
      const result = parseCrewAgentResult(received.crewAgentResult);
      if (result) this.handlers.onAgentResult?.(result);
      return;
    }
    if (received?.crewAgentStatus !== undefined) {
      const status = parseCrewAgentStatus(received.crewAgentStatus);
      if (status) this.handlers.onAgentStatus?.(status);
      return;
    }
    if (received?.crewHotBuild !== undefined) {
      const build = parseCrewHotBuild(received.crewHotBuild);
      if (build) this.handlers.onHotBuild?.(build);
      return;
    }
    if (received?.crewHotViewing !== undefined) {
      const viewing = parseCrewHotViewing(received.crewHotViewing);
      if (viewing) this.handlers.onHotViewing?.(viewing);
      return;
    }
    if (received?.crewLivePresence !== undefined) {
      const presence = parseCrewLivePresence(received.crewLivePresence);
      if (presence) this.handlers.onLivePresence?.(presence);
      return;
    }
    if (typeof received?.crewTyping?.from === "string" && received.crewTyping.from) {
      this.handlers.onTyping?.(received.crewTyping.from);
      return;
    }
    if (
      received?.crewChatImage &&
      typeof received.crewChatImage.dataUrl === "string" &&
      received.crewChatImage.dataUrl.startsWith("data:image/") &&
      received.crewChatImage.dataUrl.length <= 300_000
    ) {
      this.handlers.onChat?.({
        text: "",
        from:
          typeof received.crewChatImage.from === "string"
            ? received.crewChatImage.from
            : "",
        time: Date.now(),
        image: received.crewChatImage.dataUrl,
        imageName:
          typeof received.crewChatImage.name === "string"
            ? received.crewChatImage.name
            : undefined,
      });
      return;
    }
    if (received?.crewChat && typeof received.crewChat.text === "string" && received.crewChat.text) {
      this.handlers.onChat?.({
        text: received.crewChat.text,
        from: typeof received.crewChat.from === "string" ? received.crewChat.from : "",
        time: Date.now(),
      });
      return;
    }

    const action = String(payload.action ?? "");
    if (!action) return;

    if (action === "joined-room-complete") {
      this.handlers.onJoinedRoom?.();
      return;
    }

    if (action === "loudness") {
      const raw = payload.loudness;
      if (!raw || typeof raw !== "object") return;
      const levels: Record<string, number> = {};
      for (const [streamID, value] of Object.entries(raw)) {
        const level = Number(value);
        // VDO builds differ in loudness scale (0..1 floats vs 0..100
        // percents, rig-verified 2026-12-22): normalize percents down.
        if (Number.isFinite(level)) {
          levels[streamID] = level > 1 ? level / 100 : level;
        }
      }
      if (Object.keys(levels).length > 0) {
        this.handlers.onLevels?.(levels);
      }
      return;
    }

    const uuid = typeof payload.UUID === "string" ? payload.UUID : null;
    if (!uuid) return;
    const streamID =
      typeof payload.streamID === "string" ? payload.streamID : undefined;

    if (action === "view-connection" || action === "push-connection") {
      const direction = action === "view-connection" ? "view" : "push";
      const connected = payload.value === true;
      const peer = this.peers.get(uuid) ?? { uuid, view: false, push: false };
      peer[direction] = connected;
      if (streamID) peer.streamID = streamID;
      if (!peer.view && !peer.push) {
        this.peers.delete(uuid);
      } else {
        this.peers.set(uuid, peer);
      }
      this.emitPeers();
      return;
    }

    if (
      action === "view-connection-info" ||
      action === "push-connection-info"
    ) {
      const info = payload.value;
      if (!info || typeof info !== "object") return;
      const label = (info as { label?: unknown }).label;
      if (typeof label !== "string" || !label) return;
      const peer = this.peers.get(uuid) ?? { uuid, view: false, push: false };
      peer.label = label;
      if (streamID) peer.streamID = streamID;
      this.peers.set(uuid, peer);
      this.emitPeers();
    }
  }

  private emitPeers(): void {
    this.handlers.onPeers?.(
      [...this.peers.values()].map((p) => ({
        uuid: p.uuid,
        streamID: p.streamID,
        label: p.label,
        connected: p.view || p.push,
      })),
    );
  }
}

export type VdoTransport = {
  send: (message: Record<string, unknown>) => void;
  subscribe: (
    handler: (payload: Record<string, unknown>) => void,
  ) => () => void;
};

export function createVdoBridgeForTransport(
  transport: VdoTransport,
  handlers: VdoBridgeHandlers = {},
): VdoBridge {
  const tracker = new VdoPeerTracker(handlers);
  const unsubscribe = transport.subscribe((payload) => tracker.handle(payload));
  const send = transport.send;
  // Subscribe to loudness push (re-sent on joined-room in AppShell, since
  // this first attempt may land before the VDO page finishes loading).
  send({ getLoudness: true });
  send({ getDeviceList: true, cib: "crew-devices" });

  return {
    send,
    // VDO.Ninja `mic` command: true = unmute, false = mute, "toggle" flips.
    setMicMuted: (muted) => {
      send({ mic: !muted });
    },
    toggleMic: () => {
      send({ mic: "toggle" });
    },
    // VDO.Ninja `camera` command: true = on, false = off, "toggle" flips.
    setCamera: (enabled) => {
      send({ camera: enabled });
    },
    hangup: () => {
      send({ close: true });
    },
    destroy: () => {
      unsubscribe();
    },
  };
}

export function createVdoBridge(
  iframe: HTMLIFrameElement,
  handlers: VdoBridgeHandlers = {},
): VdoBridge {
  const targetOrigin = config.vdoOrigin;

  return createVdoBridgeForTransport(
    {
      send: (message) => {
        iframe.contentWindow?.postMessage(message, targetOrigin);
      },
      subscribe: (handler) => {
        const onMessage = (event: MessageEvent) => {
          if (event.source !== iframe.contentWindow) return;
          if (event.origin !== targetOrigin) return;
          const data = event.data;
          if (!data || typeof data !== "object") return;
          handler(data as Record<string, unknown>);
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
      },
    },
    handlers,
  );
}
