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
  /** Pick+bind this device's local repo clone for a crew room (native dialog). */
  pickProjectRepo: (crewId, channelId) =>
    ipcRenderer.invoke(
      "project:pick",
      String(crewId || ""),
      String(channelId || ""),
    ),
  /** Pick a parent folder, clone the room's repo there, and bind it (native dialog). */
  cloneProjectRepo: (crewId, channelId, repoUrl) =>
    ipcRenderer.invoke(
      "project:clone-repo",
      String(crewId || ""),
      String(channelId || ""),
      String(repoUrl || ""),
    ),
  /** Folder names for the "New project" popup; no paths cross the bridge. */
  previewNewProject: (name) =>
    ipcRenderer.invoke("new-project:preview", String(name || "")),
  /** Choose the folder new projects are made in (native dialog). */
  chooseNewProjectBase: () => ipcRenderer.invoke("new-project:choose-base"),
  /** Create a folder with git in the base folder and bind it to the room. */
  createNewProject: (crewId, channelId, name) =>
    ipcRenderer.invoke(
      "project:new",
      String(crewId || ""),
      String(channelId || ""),
      String(name || ""),
    ),
  /** Read-only status of the room's bound repo clone, or null when unbound. */
  getProjectStatus: (crewId, channelId) =>
    ipcRenderer.invoke(
      "project:status",
      String(crewId || ""),
      String(channelId || ""),
    ),
  /** Delete a crew's folder links and whisper key (touches no project files). */
  forgetCrew: (crewId, room) =>
    ipcRenderer.invoke("crew:forget", String(crewId || ""), "", String(room || "")),
  /** Forget the room's bound repo clone (touches no files). */
  unbindProject: (crewId, channelId) =>
    ipcRenderer.invoke(
      "project:unbind",
      String(crewId || ""),
      String(channelId || ""),
    ),
  /** Fetch + ff/rebase the room's bound clone (explicit user click only). */
  syncProject: (crewId, channelId) =>
    ipcRenderer.invoke(
      "project:sync",
      String(crewId || ""),
      String(channelId || ""),
    ),
  /** List local branches of the room's bound repo clone (read-only). */
  listProjectBranches: (crewId, channelId) =>
    ipcRenderer.invoke(
      "project:branches",
      String(crewId || ""),
      String(channelId || ""),
    ),
  /** Switch the room's bound clone to an existing local branch. */
  switchProjectBranch: (crewId, channelId, branch) =>
    ipcRenderer.invoke(
      "project:switch",
      String(crewId || ""),
      String(channelId || ""),
      String(branch || ""),
    ),
  /** List remote branches of the room's bound clone (read-only). */
  listRemoteBranches: (crewId, channelId, remote) =>
    ipcRenderer.invoke(
      "project:remote-branches",
      String(crewId || ""),
      String(channelId || ""),
      typeof remote === "string" && remote ? remote : "origin",
    ),
  /** Fetch one branch into refs/remotes/<remote>/<branch> (explicit refspec). */
  fetchRef: (crewId, channelId, remote, branch) =>
    ipcRenderer.invoke(
      "project:fetch-ref",
      String(crewId || ""),
      String(channelId || ""),
      String(remote || ""),
      String(branch || ""),
    ),
  /** Push one topic branch (never trunk; no force). */
  pushTopic: (crewId, channelId, remote, topic) =>
    ipcRenderer.invoke(
      "project:push-topic",
      String(crewId || ""),
      String(channelId || ""),
      String(remote || ""),
      String(topic || ""),
    ),
  /** Diff stat + capped file list between base...head. */
  diffStat: (crewId, channelId, base, head) =>
    ipcRenderer.invoke(
      "project:diff-stat",
      String(crewId || ""),
      String(channelId || ""),
      String(base || ""),
      String(head || ""),
    ),
  /** Commit list for base..head (capped 50). */
  commitRange: (crewId, channelId, base, head) =>
    ipcRenderer.invoke(
      "project:commit-range",
      String(crewId || ""),
      String(channelId || ""),
      String(base || ""),
      String(head || ""),
    ),
  /** Dry-run merge conflict check without touching the worktree. */
  mergeTreeCheck: (crewId, channelId, topic, trunk) =>
    ipcRenderer.invoke(
      "project:merge-tree-check",
      String(crewId || ""),
      String(channelId || ""),
      String(topic || ""),
      String(trunk || ""),
    ),
  /** Run a local verify argv (no shell); optional ref runs in a scratch worktree. */
  runVerify: (crewId, channelId, argv, timeoutMs, ref) =>
    ipcRenderer.invoke(
      "project:run-verify",
      String(crewId || ""),
      String(channelId || ""),
      Array.isArray(argv) ? argv : null,
      typeof timeoutMs === "number" ? timeoutMs : null,
      typeof ref === "string" ? ref : "",
    ),
  /** Fast-forward-only land of a topic onto remote trunk (no force). */
  landTopic: (crewId, channelId, remote, topic, trunk, expectedHead, verifyProof) =>
    ipcRenderer.invoke(
      "project:land",
      String(crewId || ""),
      String(channelId || ""),
      String(remote || ""),
      String(topic || ""),
      String(trunk || ""),
      typeof expectedHead === "string" ? expectedHead : "",
      typeof verifyProof === "string" ? verifyProof : "",
    ),
  /** Delete a merged remote topic branch (ancestor-guarded, never trunk). */
  deleteRemoteBranch: (crewId, channelId, remote, topic, trunk) =>
    ipcRenderer.invoke(
      "project:delete-remote-branch",
      String(crewId || ""),
      String(channelId || ""),
      String(remote || ""),
      String(topic || ""),
      typeof trunk === "string" ? trunk : "",
    ),
  /** Stage all changes and commit on the bound clone's current branch. */
  commitProject: (crewId, channelId, message) =>
    ipcRenderer.invoke(
      "project:agent-commit",
      String(crewId || ""),
      String(channelId || ""),
      String(message || ""),
    ),
  /** Push the bound clone's current branch (never protected trunk). */
  pushProjectBranch: (crewId, channelId) =>
    ipcRenderer.invoke(
      "project:agent-push",
      String(crewId || ""),
      String(channelId || ""),
    ),
  /** Pull/fetch the bound clone's current branch (no force, no overwrite). */
  pullProjectBranch: (crewId, channelId) =>
    ipcRenderer.invoke(
      "project:agent-pull",
      String(crewId || ""),
      String(channelId || ""),
    ),
  /** Recent commits of the bound clone (newest first, capped 20). */
  logProject: (crewId, channelId, limit) =>
    ipcRenderer.invoke(
      "project:agent-log",
      String(crewId || ""),
      String(channelId || ""),
      typeof limit === "number" ? limit : 10,
    ),
  /** Push one chat image into the bound repo (commit + push on working branch). */
  pushChatImageToProject: (crewId, channelId, dataUrl, name) =>
    ipcRenderer.invoke(
      "project:push-chat-image",
      String(crewId || ""),
      String(channelId || ""),
      typeof dataUrl === "string" ? dataUrl : "",
      typeof name === "string" ? name : "",
    ),
  /** Create+switch to a branch (or switch to an existing local branch). */
  branchProject: (crewId, channelId, branch) =>
    ipcRenderer.invoke(
      "project:agent-branch",
      String(crewId || ""),
      String(channelId || ""),
      String(branch || ""),
    ),
  /** List files/folders in the room's bound repo (relative safe path). */
  listProjectFiles: (crewId, channelId, relPath) =>
    ipcRenderer.invoke(
      "project:list-files",
      String(crewId || ""),
      String(channelId || ""),
      typeof relPath === "string" ? relPath : "",
    ),
  /** Read a text file from the room's bound repo (capped, binary rejected). */
  readProjectFile: (crewId, channelId, relPath) =>
    ipcRenderer.invoke(
      "project:read-file",
      String(crewId || ""),
      String(channelId || ""),
      String(relPath || ""),
    ),
  /** Atomically write a text file inside the room's bound repo. */
  writeProjectFile: (crewId, channelId, relPath, content) =>
    ipcRenderer.invoke(
      "project:write-file",
      String(crewId || ""),
      String(channelId || ""),
      String(relPath || ""),
      typeof content === "string" ? content : "",
    ),
  /** Run a build argv in the room's bound repo (no shell). */
  runProjectBuild: (crewId, channelId, argv, timeoutMs) =>
    ipcRenderer.invoke(
      "project:run-build",
      String(crewId || ""),
      String(channelId || ""),
      Array.isArray(argv) ? argv : null,
      typeof timeoutMs === "number" ? timeoutMs : null,
    ),
  /** Serve a relative build output folder inside the room's bound repo. */
  publishProjectBuild: (crewId, channelId, slug, outputDir) =>
    ipcRenderer.invoke(
      "project:publish-build",
      String(crewId || ""),
      String(channelId || ""),
      String(slug || ""),
      typeof outputDir === "string" ? outputDir : "",
    ),
  /** Serve this device's local replica for a slug (designated/convention dir). */
  startHotBuild: (crewId, slug, dir, channelId, outputDir) =>
    ipcRenderer.invoke(
      "hotload:start",
      String(crewId || ""),
      String(slug || ""),
      typeof dir === "string" && dir ? dir : "",
      String(channelId || ""),
      String(outputDir || ""),
    ),
  /** Stop serving a slug's local replica (closes server + watcher). */
  stopHotBuild: (crewId, slug) =>
    ipcRenderer.invoke("hotload:stop", String(crewId || ""), String(slug || "")),
  /** Content-hash buildId of this device's local replica for a slug. */
  hashHotBuild: (crewId, slug, dir, channelId, outputDir) =>
    ipcRenderer.invoke(
      "hotload:hash",
      String(crewId || ""),
      String(slug || ""),
      typeof dir === "string" && dir ? dir : "",
      String(channelId || ""),
      String(outputDir || ""),
    ),
  /** Designated/active status for a slug (no path, no URL). */
  getHotBuildStatus: (crewId, slug) =>
    ipcRenderer.invoke("hotload:status", String(crewId || ""), String(slug || "")),
  /** Subscribe to settled local build changes ({crewId, slug, buildId}). */
  onHotChanged: (handler) => on("hot:changed", handler),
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
  /** Load one https picture linked in chat; only ever on a click. */
  loadPictureLink: (url) =>
    ipcRenderer.invoke("picture-link:load", typeof url === "string" ? url : ""),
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
  /** Read-only AnySkill GitHub/Gitea skill library status (no token/path). */
  getSkillLibrary: () => ipcRenderer.invoke("skills:get"),
  /** Save skill library settings; token is sealed in the main process. */
  saveSkillLibrary: (input) =>
    ipcRenderer.invoke("skills:save", {
      enabled: input?.enabled === true,
      provider: String(input?.provider || "github"),
      giteaBase: String(input?.giteaBase || ""),
      repo: String(input?.repo || ""),
      branch: String(input?.branch || ""),
      token: typeof input?.token === "string" ? input.token : "",
      clearToken: input?.clearToken === true,
      demo: input?.demo === true,
    }),
  /** Sync the skill index from the configured repo/branch (explicit click). */
  syncSkillLibrary: () => ipcRenderer.invoke("skills:sync"),
  /** Read one synced skill's markdown (cached; bounded). */
  readSkill: (name) => ipcRenderer.invoke("skills:read", String(name || "")),
});
