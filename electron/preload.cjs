const { contextBridge, ipcRenderer } = require("electron");

function on(channel, handler) {
  // A non-function handler would otherwise stay attached and throw on
  // every event; refuse the subscription instead.
  if (typeof handler !== "function") return () => {};
  const listener = (_event, value) => handler(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("crewDesktop", {
  isDesktop: true,
  platform: process.platform,
  /** True only when launched with --test-hook / CREW_TEST_HOOK=1. */
  testHook: process.argv.includes("--crew-test-hook"),
  focusWindow: () => ipcRenderer.invoke("window:focus"),
  notify: (title, body) => ipcRenderer.invoke("notify", { title, body }),
  /** Which devices are on in Crew: the call page gets no other. */
  setDevicesOn: ({ mic, camera }) =>
    ipcRenderer.invoke("media:devicesOn", {
      mic: mic === true,
      camera: camera === true,
    }),
  /** The owner clicked a share button: let one request through. */
  armScreenShare: (purpose) =>
    ipcRenderer.invoke("screen:arm", purpose === "still" ? "still" : "share"),
  disarmScreenShare: () => ipcRenderer.invoke("screen:disarm"),
  onScreenShareResult: (handler) => on("screen:share-result", handler),
  setPinned: (pinned) => ipcRenderer.invoke("window:setPinned", Boolean(pinned)),
  isPinned: () => ipcRenderer.invoke("window:isPinned"),
  onPinnedChanged: (handler) => on("window:pinned-changed", handler),
  /** Register/unregister the global mute hotkey (main process globalShortcut). */
  setMicShortcut: (opts) =>
    ipcRenderer.invoke("shortcut:set-mic", {
      enabled: Boolean(opts && opts.enabled),
      accelerator:
        opts && typeof opts.accelerator === "string" ? opts.accelerator : "",
    }),
  onMicShortcutToggle: (handler) => on("shortcut:mic-toggle", handler),
  /** Error text when the hotkey is lost to another app, null once it is back. */
  onMicShortcutStatus: (handler) => on("shortcut:mic-status", handler),
  openStage: (opts) => ipcRenderer.invoke("stage:open", opts),
  closeStage: () => ipcRenderer.invoke("stage:close"),
  isStageOpen: () => ipcRenderer.invoke("stage:isOpen"),
  onStageClosed: (handler) => on("stage:closed", handler),
  sendStageCommand: (message) => ipcRenderer.send("stage:command", message),
  onStageEvent: (handler) => on("stage:event", handler),
  /** Open/focus a larger pop-out window showing a shared screen stream. */
  openScreenWindow: (opts) => ipcRenderer.invoke("screen-window:open", opts),
  closeScreenWindow: () => ipcRenderer.invoke("screen-window:close"),
  onUpdateEvent: (handler) => on("crew-update", handler),
  checkForUpdate: () => ipcRenderer.invoke("update:check"),
  downloadUpdate: () => ipcRenderer.invoke("update:download"),
  quitAndInstallUpdate: () => ipcRenderer.invoke("update:quitAndInstall"),
  openReleases: () => ipcRenderer.invoke("update:openReleases"),
  onJoinLink: (handler) => on("crew:join-link", handler),
  /** Delete a crew's whisper key and old folder links (touches no folders). */
  forgetCrew: (crewId, room) =>
    ipcRenderer.invoke("crew:forget", String(crewId || ""), String(room || "")),
  /** CORS-proof fetch via the main process (connection probe/model list only). */
  netFetch: (args) => ipcRenderer.invoke("net:fetch", args),
  /** Drop a running netFetch by the requestId it was started with. */
  netFetchCancel: (requestId) =>
    ipcRenderer.invoke("net:fetch-cancel", String(requestId || "")),
  /** Local stdio MCP server: list tools (explicit click only; no shell). */
  mcpStdioTools: (args) => ipcRenderer.invoke("mcp:stdio-tools", args),
  /** Local stdio MCP server: call one tool (explicit click only; no shell). */
  mcpStdioCall: (args) => ipcRenderer.invoke("mcp:stdio-call", args),
  /** Claude Code connection: ids, prompt and model name only (no paths). */
  claudeCodeFolder: (connectionId) =>
    ipcRenderer.invoke("claude-code:folder", String(connectionId || "")),
  claudeCodePickFolder: (connectionId) =>
    ipcRenderer.invoke("claude-code:pick-folder", String(connectionId || "")),
  claudeCodeForget: (connectionId) =>
    ipcRenderer.invoke("claude-code:forget", String(connectionId || "")),
  claudeCodeTest: (connectionId) =>
    ipcRenderer.invoke("claude-code:test", String(connectionId || "")),
  claudeCodeRun: (request) =>
    ipcRenderer.invoke("claude-code:run", {
      connectionId: String(request?.connectionId || ""),
      jobId: String(request?.jobId || ""),
      prompt: String(request?.prompt || ""),
      model: String(request?.model || ""),
    }),
  claudeCodeCancel: (jobId) =>
    ipcRenderer.invoke("claude-code:cancel", String(jobId || "")),
  /** "Free voice": speech made on this computer by a small local model. */
  freeVoiceStatus: () => ipcRenderer.invoke("voice:status"),
  freeVoiceDownload: () => ipcRenderer.invoke("voice:download"),
  freeVoiceRemove: () => ipcRenderer.invoke("voice:remove"),
  freeVoiceSpeak: (request) =>
    ipcRenderer.invoke("voice:speak", {
      text: String(request?.text || ""),
      voice: String(request?.voice || ""),
    }),
  /** Owner-only LAN whisper intake (external agents -> ElevenLabs speech). */
  getWhisperIntake: () => ipcRenderer.invoke("whisper:intake:get"),
  setWhisperIntake: (opts) =>
    ipcRenderer.invoke("whisper:intake:set", {
      enabled: Boolean(opts && opts.enabled),
      port: opts && opts.port,
    }),
  regenerateWhisperToken: () =>
    ipcRenderer.invoke("whisper:intake:regenerate"),
  onWhisperJob: (handler) => on("whisper:job", handler),
  getPendingWhispers: () => ipcRenderer.invoke("whisper:pending"),
  ackWhisper: (id) => ipcRenderer.invoke("whisper:ack", String(id || "")),
  /** Per-room Cloudflare Worker whisper config (URL + per-user token). */
  getCloudWhisper: (room) =>
    ipcRenderer.invoke("cloud-whisper:get", String(room || "")),
  setCloudWhisper: (room, opts) =>
    ipcRenderer.invoke(
      "cloud-whisper:set",
      String(room || ""),
      {
        enabled: Boolean(opts && opts.enabled),
        url: opts && typeof opts.url === "string" ? opts.url : "",
        token: opts && typeof opts.token === "string" ? opts.token : "",
        ...(opts && typeof opts.keyRoom === "string"
          ? { keyRoom: opts.keyRoom }
          : {}),
      },
    ),
  /** Persist a bounded chat image data URL to userData; returns crew-image:// ref. */
  saveChatImage: (dataUrl) =>
    ipcRenderer.invoke(
      "chat-image:save",
      typeof dataUrl === "string" ? dataUrl : "",
    ),
  /** Prune unreferenced local chat image files (refs kept). */
  pruneChatImages: (refs) =>
    ipcRenderer.invoke(
      "chat-image:prune",
      Array.isArray(refs) ? refs.slice(0, 5000) : [],
    ),
  /** Load one https picture linked in chat; only ever on a click. */
  loadPictureLink: (url) =>
    ipcRenderer.invoke("picture-link:load", typeof url === "string" ? url : ""),
  /** Save new messages of a room PixelCrow may read. */
  appendRoomMessages: (args) => ipcRenderer.invoke("room-reader:append", args),
  /** Take what PixelCrow wants to say in these rooms out of its outbox. */
  takeRoomPosts: (args) => ipcRenderer.invoke("room-reader:take-posts", args),
  /** Delete what was saved of a room for PixelCrow. */
  forgetRoomMessages: (crewId, channelId) =>
    ipcRenderer.invoke(
      "room-reader:forget",
      String(crewId || ""),
      String(channelId || ""),
    ),
  /** Save an image via one native Save dialog (validated data URL + name). */
  saveImageAs: (args) =>
    ipcRenderer.invoke("image:save-as", {
      dataUrl: String(args?.dataUrl || ""),
      name: String(args?.name || ""),
    }),
  /** Write text to the OS clipboard via the main process. */
  copyText: (text) =>
    ipcRenderer.invoke("clipboard:write", typeof text === "string" ? text : ""),
  /** Seal a connection secret via OS-backed safeStorage (null if unavailable). */
  sealSecret: (plain) => {
    if (typeof plain !== "string") return null;
    try {
      const result = ipcRenderer.sendSync("secret:seal", plain);
      return typeof result === "string" && result ? result : null;
    } catch {
      return null;
    }
  },
  /** Unseal a stored connection secret (null on failure/unavailable). */
  unsealSecret: (sealed) => {
    if (typeof sealed !== "string") return null;
    try {
      const result = ipcRenderer.sendSync("secret:unseal", sealed);
      return typeof result === "string" && result ? result : null;
    } catch {
      return null;
    }
  },
});
