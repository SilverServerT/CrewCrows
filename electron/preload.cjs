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
  focusWindow: () => ipcRenderer.invoke("window:focus"),
  notify: (title, body) => ipcRenderer.invoke("notify", { title, body }),
  setPinned: (pinned) => ipcRenderer.invoke("window:setPinned", Boolean(pinned)),
  isPinned: () => ipcRenderer.invoke("window:isPinned"),
  onPinnedChanged: (handler) => on("window:pinned-changed", handler),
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
  downloadUpdate: () => ipcRenderer.invoke("update:download"),
  quitAndInstallUpdate: () => ipcRenderer.invoke("update:quitAndInstall"),
  openReleases: () => ipcRenderer.invoke("update:openReleases"),
  onJoinLink: (handler) => on("crew:join-link", handler),
  /** Pick+bind this device's local repo clone for a crew (native dialog). */
  pickProjectRepo: (crewId) => ipcRenderer.invoke("project:pick", String(crewId || "")),
  /** Read-only status of the bound repo clone, or null when unbound. */
  getProjectStatus: (crewId) =>
    ipcRenderer.invoke("project:status", String(crewId || "")),
  /** Forget the bound repo clone for a crew (touches no files). */
  unbindProject: (crewId) =>
    ipcRenderer.invoke("project:unbind", String(crewId || "")),
  /** Fetch + ff/rebase the bound clone (explicit user click only). */
  syncProject: (crewId) =>
    ipcRenderer.invoke("project:sync", String(crewId || "")),
  /** List local branches of the bound repo clone (read-only). */
  listProjectBranches: (crewId) =>
    ipcRenderer.invoke("project:branches", String(crewId || "")),
  /** Switch the bound clone to an existing local branch. */
  switchProjectBranch: (crewId, branch) =>
    ipcRenderer.invoke(
      "project:switch",
      String(crewId || ""),
      String(branch || ""),
    ),
  /** List remote branches of the bound clone (read-only). */
  listRemoteBranches: (crewId, remote) =>
    ipcRenderer.invoke(
      "project:remote-branches",
      String(crewId || ""),
      typeof remote === "string" && remote ? remote : "origin",
    ),
  /** Fetch one branch into refs/remotes/<remote>/<branch> (explicit refspec). */
  fetchRef: (crewId, remote, branch) =>
    ipcRenderer.invoke(
      "project:fetch-ref",
      String(crewId || ""),
      String(remote || ""),
      String(branch || ""),
    ),
  /** Push one topic branch (never trunk; no force). */
  pushTopic: (crewId, remote, topic) =>
    ipcRenderer.invoke(
      "project:push-topic",
      String(crewId || ""),
      String(remote || ""),
      String(topic || ""),
    ),
  /** Diff stat + capped file list between base...head. */
  diffStat: (crewId, base, head) =>
    ipcRenderer.invoke(
      "project:diff-stat",
      String(crewId || ""),
      String(base || ""),
      String(head || ""),
    ),
  /** Commit list for base..head (capped 50). */
  commitRange: (crewId, base, head) =>
    ipcRenderer.invoke(
      "project:commit-range",
      String(crewId || ""),
      String(base || ""),
      String(head || ""),
    ),
  /** Dry-run merge conflict check without touching the worktree. */
  mergeTreeCheck: (crewId, topic, trunk) =>
    ipcRenderer.invoke(
      "project:merge-tree-check",
      String(crewId || ""),
      String(topic || ""),
      String(trunk || ""),
    ),
  /** Run a local verify argv (no shell); optional ref runs in a scratch worktree. */
  runVerify: (crewId, argv, timeoutMs, ref) =>
    ipcRenderer.invoke(
      "project:run-verify",
      String(crewId || ""),
      Array.isArray(argv) ? argv : null,
      typeof timeoutMs === "number" ? timeoutMs : null,
      typeof ref === "string" ? ref : "",
    ),
  /** Fast-forward-only land of a topic onto remote trunk (no force). */
  landTopic: (crewId, remote, topic, trunk, expectedHead) =>
    ipcRenderer.invoke(
      "project:land",
      String(crewId || ""),
      String(remote || ""),
      String(topic || ""),
      String(trunk || ""),
      typeof expectedHead === "string" ? expectedHead : "",
    ),
  /** Delete a merged remote topic branch (ancestor-guarded, never trunk). */
  deleteRemoteBranch: (crewId, remote, topic, trunk) =>
    ipcRenderer.invoke(
      "project:delete-remote-branch",
      String(crewId || ""),
      String(remote || ""),
      String(topic || ""),
      typeof trunk === "string" ? trunk : "",
    ),
  /** Pick+serve this device's build folder for a topic slug (native dialog). */
  pickHotBuild: (crewId, slug) =>
    ipcRenderer.invoke("hotload:pick", String(crewId || ""), String(slug || "")),
  /** Serve this device's local replica for a slug (designated/convention dir). */
  startHotBuild: (crewId, slug, dir) =>
    ipcRenderer.invoke(
      "hotload:start",
      String(crewId || ""),
      String(slug || ""),
      typeof dir === "string" && dir ? dir : "",
    ),
  /** Stop serving a slug's local replica (closes server + watcher). */
  stopHotBuild: (crewId, slug) =>
    ipcRenderer.invoke("hotload:stop", String(crewId || ""), String(slug || "")),
  /** Content-hash buildId of this device's local replica for a slug. */
  hashHotBuild: (crewId, slug, dir) =>
    ipcRenderer.invoke(
      "hotload:hash",
      String(crewId || ""),
      String(slug || ""),
      typeof dir === "string" && dir ? dir : "",
    ),
  /** Designated/active status for a slug (no path, no URL). */
  getHotBuildStatus: (crewId, slug) =>
    ipcRenderer.invoke("hotload:status", String(crewId || ""), String(slug || "")),
  /** Subscribe to settled local build changes ({crewId, slug, buildId}). */
  onHotChanged: (handler) => on("hot:changed", handler),
  /** CORS-proof fetch via the main process (connection probe/model list only). */
  netFetch: (args) => ipcRenderer.invoke("net:fetch", args),
  /** Local stdio MCP server: list tools (explicit click only; no shell). */
  mcpStdioTools: (args) => ipcRenderer.invoke("mcp:stdio-tools", args),
  /** Local stdio MCP server: call one tool (explicit click only; no shell). */
  mcpStdioCall: (args) => ipcRenderer.invoke("mcp:stdio-call", args),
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
