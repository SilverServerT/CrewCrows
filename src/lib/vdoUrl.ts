// Every VDO.Ninja address the app builds, and the theme inside it.

import { config, type Channel } from "../config";
import slot1 from "../assets/brand/slot-1.webp?inline";
import slot2 from "../assets/brand/slot-2.webp?inline";
import slot3 from "../assets/brand/slot-3.webp?inline";
import slot4 from "../assets/brand/slot-4.webp?inline";
import { accentPreset, backgroundVarsFor } from "./accent";
import { type VideoQualityId, videoQualityPreset } from "./vdoPrefs";
import { screenShareLabel } from "./vdoLabels";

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
  /**
   * Start with the mic muted (VDO &mute) until the `mic` command unmutes it.
   * The app always sets this, so no reload can publish audio before the
   * mute state is applied, and toggling mute never changes the URL.
   */
  startMuted?: boolean;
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
  /** Mixer layout preset id (see LAYOUT_PRESETS). */
  layout?: string;
  /** Embedded video Stack uses the iframe mixer and a bundled backdrop. */
  cameraStack?: boolean;
  /**
   * Join as a screen-share publisher (&screenshare autostart) instead of
   * the webcam autostart. Dedicated screen guests use the same param via
   * `buildScreenShareUrl` (hidden second guest); the main
   * camera/mic/chat guest never requests screenshare. Required because
   * VDO's previewWebcam latches its internal activatedStream flag with
   * no reset, after which the publishScreen iframe command silently
   * no-ops (verified in VDO's live lib.js during the CrewCrows share
   * spike). Screenshare mode publishes the display track from page load.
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

const COMMON_THEME_CSS = `
body{background:#14211c!important}
#main,.main,#videos,.videoContainer{background:#14211c!important}
.holder>video{border:2px solid #3dba8c73!important;border-radius:14px;background:transparent!important}
.holder::after{content:"";position:absolute;inset:0;border-radius:14px;pointer-events:none;z-index:2;background:linear-gradient(180deg,transparent 55%,#0309077a)}
video[data-speaking="1"],video[data-speaking="2"]{outline:3px solid #3dba8c!important;outline-offset:-3px;box-shadow:0 0 0 2px #3dba8c59,0 0 20px #3dba8c80!important}
.video-label{z-index:5;background:linear-gradient(180deg,#182c24f0,#0e1a15f0)!important;color:#e8f2ed!important;border:1px solid #b4d2c629!important;border-radius:8px!important;padding:5px 10px!important;font-family:Fredoka,system-ui,-apple-system,'Segoe UI',sans-serif!important;font-weight:600}
.video-label>span:nth-child(2){color:#9bb5aa!important}
.video-label::before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;background:#3dba8c;margin-right:6px;vertical-align:1px}
`.trim();

export const VDO_THEME_CSS = COMMON_THEME_CSS + `
#videos,#gridlayout{counter-reset:crew-tile}
.holder{position:relative;counter-increment:crew-tile;border-radius:14px;box-shadow:0 8px 24px #00000059;background:#0f1e18 url("${slot1}") center/cover no-repeat!important}
.container_holder_video:nth-child(4n+2) .holder{background-image:url("${slot2}")!important}
.container_holder_video:nth-child(4n+3) .holder{background-image:url("${slot3}")!important}
.container_holder_video:nth-child(4n+4) .holder{background-image:url("${slot4}")!important}
.holder::before{content:counter(crew-tile);position:absolute;top:8px;left:8px;z-index:6;min-width:22px;height:22px;padding:0 6px;display:grid;place-items:center;border-radius:999px;background:linear-gradient(135deg,#4fd39f,#2f9a74);color:#04120c;font-size:12px;font-weight:800;line-height:1;box-shadow:0 2px 8px #00000073}
.container_holder_video:nth-child(4n+2) .holder::before{background:linear-gradient(135deg,#7fb0ff,#4d84e8);color:#061224}
.container_holder_video:nth-child(4n+3) .holder::before{background:linear-gradient(135deg,#c39aff,#8b5ce8);color:#170b2e}
.container_holder_video:nth-child(4n+4) .holder::before{background:linear-gradient(135deg,#ffc46b,#e08a2e);color:#2b1602}
.container_holder_video:nth-child(4n+2) .video-label::before{background:#4da3e8}
.container_holder_video:nth-child(4n+3) .video-label::before{background:#9b7bea}
.container_holder_video:nth-child(4n+4) .video-label::before{background:#e8a33d}
`.trim();

// Stack uses VDO's native name labels; style them as soft dark pills with a
// colored status dot instead of numbered badges.
const CAMERA_STACK_CSS = COMMON_THEME_CSS + `
.holder{box-shadow:0 8px 24px #00000059}
.video-label{display:inline-flex!important;align-items:center;gap:7px;padding:6px 12px!important;border-radius:999px!important;background:linear-gradient(180deg,#1b3028f2,#0d1914f2)!important;border:1px solid #b4d2c63d!important;box-shadow:0 4px 14px #00000066,inset 0 1px 0 #ffffff14!important;color:#f2f8f5!important;font-weight:600!important;letter-spacing:.01em;line-height:1.15!important;text-shadow:none!important}
.video-label::before{width:9px!important;height:9px!important;margin-right:0!important;box-shadow:0 0 0 2px #3dba8c33!important}
.container_holder_video:nth-child(4n+2) .video-label::before{box-shadow:0 0 0 2px #4da3e833!important}
.container_holder_video:nth-child(4n+3) .video-label::before{box-shadow:0 0 0 2px #9b7bea33!important}
.container_holder_video:nth-child(4n+4) .video-label::before{box-shadow:0 0 0 2px #e8a33d33!important}
`.trim();

/**
 * Video each person asks for in total (kbps, VDO `trb`), split evenly over
 * the visible cameras: 1210 with two people, 605 with three, 403 with four.
 * The sender's own tier can still lower it. The first director's value replaces every guest's own, so the
 * presence page and all guests must use this one number.
 * 1210, not 1200: at 600 or less per camera VDO.Ninja halves the picture.
 */
export const ROOM_RECEIVE_KBPS = "1210";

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
    // Stack = 4 fixed crow slots by default: rows are always exactly 1/4
    // of the stage height, so a single live camera stays in row 1 over
    // the parent's crow-row backdrop (rows 2-4) instead of stretching to
    // fill the stage. With 2+ live holders, drop the fixed rows and let
    // grid-auto-rows split the stage evenly across 2..4 tiles.
    // (Transparent-guest crow-on-exit was tried: Electron paints the
    // iframe backdrop white here — reverted to opaque guest.)
    (isStack
      ? `#gridlayout{grid-template-rows:repeat(4,minmax(0,1fr));grid-auto-rows:minmax(0,1fr)}` +
        // 2+ direct .container_holder_video children: adaptive equal rows.
        // 0-1 children: keep the fixed 4 crow-slot rows above.
        `#gridlayout:has(>.container_holder_video ~ .container_holder_video){grid-template-rows:none}` +
        `.container_holder_video{height:100%!important}` +
        `.holder{height:100%!important;aspect-ratio:auto!important}` +
        `.holder video{width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;object-fit:cover!important}`
      : ``)
  );
}

/** Keep only the small theme in the URL. Stack artwork travels separately. */
export function buildVdoThemeCss(
  accentId = "green",
  light = false,
  layoutId?: string,
  hideSelfPreview = false,
  cameraStack = false,
): string {
  const p = accentPreset(accentId);
  const css = cameraStack ? CAMERA_STACK_CSS : VDO_THEME_CSS;
  let themed = css.replaceAll("rgba(61,186,140", `rgba(${p.rgb}`)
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
  if (cameraStack) return themed;
  // With the camera off, VDO still paints a black disabled self-preview
  // track over the tile; hide it so the slot placeholder crow shows.
  const selfPreviewCss = hideSelfPreview
    ? "#container,#videosource{display:none!important}"
    : "";
  return themed + (layoutId ? layoutThemeCss(layoutId) : "") + selfPreviewCss;
}

function base64Encode(ascii: string): string {
  // Theme CSS is pure ASCII; btoa exists in browsers, Electron, and Node >= 16.
  return btoa(ascii);
}

/**
 * Close the two VDO.Ninja peer-to-peer features the app never uses:
 *  - stops a peer's shared website being embedded in our stage (base64css
 *    does not block this when embedded);
 *  - stops a peer offering files/drawings in our UI.
 * Added to every guest and view URL we build. The short aliases `nif` and
 * `nofiles` are exact synonyms of `noiframe` / `nofileshare` in the live
 * source (main.js), and save ~9 characters against the ~8 KB stage-URL
 * limit. Safety parameters: never drop them to shorten a URL.
 */
function closePeerExtras(url: URL): void {
  url.searchParams.set("nif", "");
  url.searchParams.set("nofiles", "");
}

/** The VDO.Ninja server rejects longer addresses (414 from about 8195). */
const MAX_VDO_URL_LENGTH = 8192;

/**
 * Long names or device ids can push a guest URL over the server limit. Drop
 * the pictures behind empty tiles first, then the theme, so the page still
 * loads. Every other parameter stays: some of them keep the guest safe.
 */
function fitVdoUrl(url: URL): string {
  if (url.href.length > MAX_VDO_URL_LENGTH) {
    const css = atob(url.searchParams.get("base64css") ?? "");
    const plain = css.replace(/url\("data:[^"]*"\)/g, "none");
    url.searchParams.set("base64css", base64Encode(plain));
  }
  if (url.href.length > MAX_VDO_URL_LENGTH) url.searchParams.delete("base64css");
  return url.toString();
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
  // The app never embeds a peer's shared website or accepts a peer's files,
  // so close both peer features on every guest (see closePeerExtras).
  closePeerExtras(url);
  // Right-size publish/receive for small tiles (docs: bitrate params):
  // capture tier per VIDEO_QUALITIES (default 720p30), per-feed outbound
  // target/caps, total receive budget split across visible feeds.
  // No &scale= by default: VDO.Ninja then asks each sender for the size of
  // the tile, so a small tile gets a small picture. receiverScale overrides
  // if set, and switches that automatic sizing off.
  const qPreset = videoQualityPreset(opts.quality);
  url.searchParams.set("quality", qPreset.quality);
  url.searchParams.set("maxframerate", "30");
  url.searchParams.set("ovb", qPreset.ovb);
  url.searchParams.set("mvb", qPreset.mvb);
  url.searchParams.set("rbr", qPreset.rbr);
  url.searchParams.set("trb", ROOM_RECEIVE_KBPS);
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
  if (opts.cameraStack) {
    // Native rows keep the first camera at quarter height even before the
    // stream IDs arrive. The bridge sends the artwork and slot positions.
    url.searchParams.set("rows", "4");
    url.searchParams.set("style", "1");
    url.searchParams.set("cover", "");
    url.searchParams.set("margin", "5");
    url.searchParams.set("rounded", "14");
  }
  url.searchParams.set(
    "base64css",
    base64Encode(
      buildVdoThemeCss(opts.accent, opts.light, opts.layout, camOff, opts.cameraStack),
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
    // Screen-share publisher join: autostart publishes the display
    // instead of the webcam preview (see BuildVdoUrlOptions.screenshare).
    // Empty value keeps session.screenshare === true (VDO picker flow,
    // no auto-source).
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
  if (opts.startMuted) url.searchParams.set("mute", "");

  return fitVdoUrl(url);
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
 * Dedicated screen guests join a sibling group (`<channel>:screen`) so the
 * main webcam mixer never renders them as an extra participant/tile; direct
 * view URLs (chat preview, pop-out, tiles layout) still resolve them.
 */
export function screenGroupFor(channelId: string): string {
  return `${channelId}:screen`;
}

/**
 * Hidden second-guest URL that publishes the OBS Virtual Camera device as
 * a camera feed (1080p tier for sharp text), separate from the main webcam
 * guest. Used for the OBS screen-share fallback without changing webcam.
 */
export function buildObsShareUrl(opts: {
  displayName: string;
  channel: Channel;
  room?: string;
  password?: string;
  deviceId: string;
}): string {
  const url = new URL(config.vdoOrigin + "/");
  url.searchParams.set("room", opts.room ?? config.vdoRoom);
  url.searchParams.set("password", opts.password ?? config.vdoPassword);
  url.searchParams.set("label", screenShareLabel(opts.displayName));
  url.searchParams.set("group", screenGroupFor(opts.channel.id));
  url.searchParams.set("groupmode", "");
  url.searchParams.set("cleanoutput", "");
  url.searchParams.set("autostart", "");
  url.searchParams.set("hidechat", "");
  url.searchParams.set("push", "");
  url.searchParams.set("webcam", "");
  closePeerExtras(url);
  if (opts.deviceId) url.searchParams.set("videodevice", opts.deviceId);
  url.searchParams.set("audiodevice", "0");
  url.searchParams.set("quality", "0");
  url.searchParams.set("maxframerate", "30");
  // Keep text at full size and drop frames instead. Only together with the
  // preview limit in buildScreenFeedUrl: alone it makes previews heavier.
  url.searchParams.set("contenthint", "detail");
  url.searchParams.set("ovb", "2500");
  url.searchParams.set("mvb", "3000");
  url.searchParams.set("rbr", "2500");
  url.searchParams.set("trb", "6000");
  if (
    typeof window !== "undefined" &&
    window.location.origin.startsWith("http")
  ) {
    url.searchParams.set("iframetarget", window.location.origin);
  }
  return url.toString();
}

/**
 * Minimal hidden-iframe URL for the second VDO guest that publishes only
 * the screen while the main guest stays on camera/mic/chat. No theme CSS
 * (keeps the URL short), no audio, screen video only.
 */
export function buildScreenShareUrl(opts: {
  displayName: string;
  channel: Channel;
  room?: string;
  password?: string;
}): string {
  const url = new URL(config.vdoOrigin + "/");
  url.searchParams.set("room", opts.room ?? config.vdoRoom);
  url.searchParams.set("password", opts.password ?? config.vdoPassword);
  url.searchParams.set("label", screenShareLabel(opts.displayName));
  url.searchParams.set("group", screenGroupFor(opts.channel.id));
  url.searchParams.set("groupmode", "");
  url.searchParams.set("cleanoutput", "");
  url.searchParams.set("autostart", "");
  url.searchParams.set("hidechat", "");
  url.searchParams.set("push", "");
  url.searchParams.set("screenshare", "");
  closePeerExtras(url);
  url.searchParams.set("audiodevice", "0");
  url.searchParams.set("screensharevideoonly", "");
  url.searchParams.set("trb", "3000");
  if (
    typeof window !== "undefined" &&
    window.location.origin.startsWith("http")
  ) {
    url.searchParams.set("iframetarget", window.location.origin);
  }
  return url.toString();
}

/**
 * Hidden director-observer URL for room presence counts. A director
 * receives getDetails with per-stream `group` fields for every guest in
 * the room (all Crew channels), which a normal group member cannot see.
 * `pauseinvisible` keeps the hidden director page from decoding media.
 *
 * Keep its claim on the room: do not add `noclaim`.
 */
export function buildPresenceUrl(opts?: { room?: string; password?: string }): string {
  const url = new URL(config.vdoOrigin + "/");
  url.searchParams.set("director", opts?.room ?? config.vdoRoom);
  url.searchParams.set("password", opts?.password ?? config.vdoPassword);
  url.searchParams.set("label", "CrewPresence");
  url.searchParams.set("cleanoutput", "");
  url.searchParams.set("autostart", "");
  url.searchParams.set("pauseinvisible", "");
  // Guests take the first director's budget over their own, so this is the
  // value that counts. Without it everyone drops to the 500 kbps default.
  url.searchParams.set("trb", ROOM_RECEIVE_KBPS);
  // Presence only reads getDetails; it never needs to hear anyone. `noaudio`
  // stops this hidden page pulling ~131 kbps of audio from every guest.
  // (Not `novideo`: that would break per-group camera counts.)
  url.searchParams.set("noaudio", "");
  closePeerExtras(url);
  return url.toString();
}
