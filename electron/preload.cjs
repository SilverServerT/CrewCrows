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
  onUpdateEvent: (handler) => on("crew-update", handler),
  downloadUpdate: () => ipcRenderer.invoke("update:download"),
  quitAndInstallUpdate: () => ipcRenderer.invoke("update:quitAndInstall"),
  openReleases: () => ipcRenderer.invoke("update:openReleases"),
  onJoinLink: (handler) => on("crew:join-link", handler),
  /** List screen/window sources for the consented screenshot picker. */
  listScreenSources: () => ipcRenderer.invoke("screen:listSources"),
  /** Capture one previously listed source id to a PNG data URL (or null). */
  captureScreen: (sourceId) =>
    ipcRenderer.invoke("screen:capture", String(sourceId || "")),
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
});
