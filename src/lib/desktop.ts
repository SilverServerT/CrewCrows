import type {
  McpStdioCallResult,
  McpStdioToolsResult,
} from "./mcp";

/**
 * Renderer-side handle to the Electron main process (injected by
 * electron/preload.cjs). `null` in a plain browser tab.
 */
export type ClaudeCodeFailure = { ok: false; code: string; error: string };
/** `name` is the folder's name only; the path stays in the main process. */
export type ClaudeCodeFolderResult =
  | { ok: true; name: string | null }
  | ClaudeCodeFailure;
export type ClaudeCodeTestResult =
  | { ok: true; version: string; folder: string }
  | ClaudeCodeFailure;
export type ClaudeCodeRunResult =
  | { ok: true; text: string }
  | ClaudeCodeFailure;

export type FreeVoiceStatus = {
  installed: boolean;
  downloading: boolean;
  /** 0 to 99 while downloading. */
  percent: number;
};

export type PictureLinkResult =
  | { ok: true; mime: string; bytes: Uint8Array<ArrayBuffer> }
  | { ok: false; error: string };

export type ScreenShareResult = {
  purpose: "share" | "still";
  /** `misused`: the page recorded without asking for the chosen source. */
  status: "started" | "cancelled" | "failed" | "timeout" | "misused";
};

export type CrewDesktop = {
  claudeCodeFolder: (connectionId: string) => Promise<ClaudeCodeFolderResult>;
  /** Native folder dialog. */
  claudeCodePickFolder: (
    connectionId: string,
  ) => Promise<ClaudeCodeFolderResult>;
  claudeCodeForget: (connectionId: string) => Promise<void>;
  /** Program, version, login and folder; asks no question. */
  claudeCodeTest: (connectionId: string) => Promise<ClaudeCodeTestResult>;
  claudeCodeRun: (request: {
    connectionId: string;
    jobId: string;
    prompt: string;
    model?: string;
  }) => Promise<ClaudeCodeRunResult>;
  claudeCodeCancel: (jobId: string) => Promise<void>;
  freeVoiceStatus: () => Promise<FreeVoiceStatus>;
  /** Owner click only: fetches the fixed, checked voice files once. */
  freeVoiceDownload: () => Promise<{ ok: true } | { ok: false; error: string }>;
  freeVoiceRemove: () => Promise<{ ok: true } | { ok: false; error: string }>;
  /** 16-bit WAV, made on this computer. */
  freeVoiceSpeak: (request: {
    text: string;
    voice: string;
  }) => Promise<
    { ok: true; audioBase64: string } | { ok: false; error: string }
  >;
  isDesktop: true;
  platform: string;
  /** True only when launched with --test-hook / CREW_TEST_HOOK=1. */
  testHook?: boolean;
  /** Bring the main window to front (notification click, etc.). */
  focusWindow: () => Promise<void>;
  /** Show a native desktop notification (click focuses the window). */
  notify: (title: string, body?: string) => Promise<void>;
  /** Which devices the call page may open; off until said otherwise. */
  setDevicesOn: (devices: { mic: boolean; camera: boolean }) => Promise<void>;
  /** After the owner's click: let one screen request through. */
  armScreenShare: (purpose: "share" | "still") => Promise<boolean>;
  /** Withdraw that click. */
  disarmScreenShare: () => Promise<void>;
  onScreenShareResult: (
    handler: (result: ScreenShareResult) => void,
  ) => () => void;
  /** Toggle/enforce always-on-top for the main window. Resolves to the new state. */
  setPinned: (pinned: boolean) => Promise<boolean>;
  isPinned: () => Promise<boolean>;
  onPinnedChanged: (handler: (pinned: boolean) => void) => () => void;
  /** Register/unregister the global mute hotkey (main globalShortcut). */
  setMicShortcut: (opts: {
    enabled: boolean;
    accelerator: string;
  }) => Promise<{ ok: true; registered: boolean } | { ok: false; error: string }>;
  /** Fired by main when the global mute hotkey toggles while unfocused. */
  onMicShortcutToggle: (
    handler: (opts?: { muteOnly?: boolean }) => void,
  ) => () => void;
  /** Error text when the hotkey is lost to another app, null once it is back. */
  onMicShortcutStatus?: (handler: (error: string | null) => void) => () => void;
  /** Open the popped-out stage window for a VDO.Ninja URL. */
  openStage: (opts: { url: string; title: string }) => Promise<boolean>;
  closeStage: () => Promise<void>;
  isStageOpen: () => Promise<boolean>;
  onStageClosed: (handler: () => void) => () => void;
  /** Send a VDO.Ninja iframe-API command to the popped-out stage. */
  sendStageCommand: (message: Record<string, unknown>) => void;
  /** Subscribe to VDO.Ninja event payloads forwarded from the stage window. */
  onStageEvent: (
    handler: (payload: Record<string, unknown>) => void,
  ) => () => void;
  /** Open/focus a larger pop-out window showing a shared screen view URL. */
  openScreenWindow: (opts: { url: string; title: string }) => Promise<boolean>;
  closeScreenWindow: () => Promise<void>;
  /** Subscribe to auto-update events from the main process. */
  onUpdateEvent: (handler: (info: CrewUpdateInfo) => void) => () => void;
  /**
   * Look for an update in the app's own feed now, at most once per 10
   * minutes. "unavailable": this build does not update itself.
   */
  checkForUpdate: () => Promise<{
    status: "checking" | "recent" | "unavailable";
  }>;
  /** Download a pending update (falls back to the releases page). */
  downloadUpdate: () => Promise<{ ok: boolean }>;
  /** Restart into a downloaded update. */
  quitAndInstallUpdate: () => Promise<void>;
  /** Open the GitHub releases page in the system browser. */
  openReleases: () => Promise<void>;
  /** Subscribe to validated crew://join/<code> deep-link deliveries. */
  onJoinLink: (handler: (code: string) => void) => () => void;
  /** Delete what main stores about a crew; project folders stay. */
  forgetCrew: (
    crewId: string,
    room: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Local stdio MCP server: initialize + list tools (explicit click only). */
  /** Drop a `netFetch` request by its `requestId`; absent on older shells. */
  netFetchCancel?: (requestId: string) => Promise<void>;
  mcpStdioTools: (args: {
    command: string;
    timeoutMs?: number;
  }) => Promise<McpStdioToolsResult>;
  /** Local stdio MCP server: call one tool (explicit click only). */
  mcpStdioCall: (args: {
    command: string;
    name: string;
    arguments?: Record<string, unknown>;
    timeoutMs?: number;
  }) => Promise<McpStdioCallResult>;
  /** Owner-only LAN whisper intake (external agents -> ElevenLabs speech). */
  getWhisperIntake: () => Promise<WhisperIntakeStatus>;
  setWhisperIntake: (opts: {
    enabled: boolean;
    port: number;
  }) => Promise<WhisperIntakeStatus>;
  regenerateWhisperToken: () => Promise<WhisperIntakeStatus>;
  onWhisperJob: (handler: (job: WhisperIntakeJob) => void) => () => void;
  getPendingWhispers: () => Promise<WhisperIntakeJob[]>;
  ackWhisper: (id: string) => Promise<boolean>;
  /** Per-room Cloudflare Worker whisper config (URL + per-user token). */
  getCloudWhisper: (room: string) => Promise<CloudWhisperConfigStatus>;
  setCloudWhisper: (
    room: string,
    opts: { enabled: boolean; url: string; token: string; keyRoom?: string },
  ) => Promise<CloudWhisperConfigStatus>;
  /** Persist a bounded chat image data URL locally; returns a crew-image:// ref. */
  saveChatImage: (dataUrl: string) => Promise<ChatImageSaveResult>;
  /** A picture linked in chat, fetched by main on a click; absent on older shells. */
  loadPictureLink?: (url: string) => Promise<PictureLinkResult>;
  /** Delete local chat image files not referenced by the given refs. */
  pruneChatImages: (
    refs: string[],
  ) => Promise<{ ok: boolean; removed: number }>;
  /** Save new messages of a room PixelCrow may read; known ones are skipped. */
  appendRoomMessages: (args: {
    crewId: string;
    channelId: string;
    messages: RoomMessage[];
  }) => Promise<{ ok: true; added: number } | { ok: false; error: string }>;
  /** Take what PixelCrow wants to say in these rooms out of its outbox. */
  takeRoomPosts: (args: {
    crewId: string;
    channelIds: string[];
  }) => Promise<Array<{ channelId: string; uid: string; text: string }>>;
  /** Delete what was saved of a room for PixelCrow. */
  forgetRoomMessages: (crewId: string, channelId: string) => Promise<boolean>;
  /** Save an image via one native Save dialog; resolves ok/canceled/error. */
  saveImageAs: (args: {
    dataUrl: string;
    name?: string;
  }) => Promise<{ ok: boolean; canceled?: boolean; error?: string }>;
  /** Write text to the OS clipboard via the main process. */
  copyText: (text: string) => Promise<boolean>;
  /** Seal a connection secret with OS-backed safeStorage; null if unavailable. */
  sealSecret: (plain: string) => string | null;
  /** Unseal a stored connection secret; null on failure/unavailable. */
  unsealSecret: (sealed: string) => string | null;
};

/** A person's chat message as an outside AI may read it. */
export type RoomMessage = {
  uid: string;
  time: number;
  from: string;
  text: string;
  /** Typed on this computer. Other names are only what people call themselves. */
  here?: boolean;
  /** Whose copy of the chat it came from, when it was sent while we were away. */
  via?: string;
  /** Stored picture, `crew-image://`. */
  image?: string;
};

export type WhisperIntakeConfig = {
  enabled: boolean;
  port: number;
  token: string;
  listening: boolean;
  lanUrls: string[];
  error?: string;
};

export type WhisperIntakeStatus =
  | ({ ok: true } & WhisperIntakeConfig)
  | { ok: false; error: string };

export type WhisperIntakeJob = {
  id: string;
  text: string;
  public: boolean;
  /** Optional image data URL (agent-generated image posted to chat). */
  image?: string;
  imageName?: string;
  /** What the picture was made with, as its AI tells it. */
  prompt?: string;
  model?: string;
  sender?: string;
  channelId?: string;
  ts: number;
};

export type CloudWhisperConfigStatus =
  | {
      ok: true;
      room: string;
      enabled: boolean;
      url: string;
      token: string;
      /** Room the key was made for, when the crew has moved since. */
      keyRoom?: string;
    }
  | { ok: false; error: string };

export type ChatImageSaveResult =
  | { ok: true; ref: string }
  | { ok: false; error: string };

export type CrewUpdateInfo = {
  type: "available" | "downloaded" | "error";
  version: string;
  /** True for a cross-major update (manual install via releases page). */
  major?: boolean;
};

declare global {
  interface Window {
    crewDesktop?: CrewDesktop;
  }
}

export function getDesktop(): CrewDesktop | null {
  if (typeof window === "undefined") return null;
  return window.crewDesktop ?? null;
}
