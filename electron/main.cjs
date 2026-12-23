const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, Notification, safeStorage, Tray, session, shell } = require("electron");
const { autoUpdater } = require("electron-updater");
const gitRunner = require("./gitRunner.cjs");
const hotloadServer = require("./hotloadServer.cjs");
const mcpStdio = require("./mcpStdio.cjs");
const { createWhisperIntake } = require("./whisperIntake.cjs");
const { createCloudWhisperConfig } = require("./cloudWhisperConfig.cjs");
const os = require("node:os");

// Pin the profile directory explicitly: launching via
// `electron electron/main.cjs` otherwise defaults the app name to
// "Electron" (~/.config/Electron) while packaged builds use the
// package name (~/.config/crew-ai-crows) — splitting the user's
// crews/session across two profiles. This fork deliberately uses
// its own profile ("crewai-crows", ~/.config/crewai-crows): it
// shares the `crew://` protocol and the crew invite format with
// upstream Crew (see docs/agent-contract.md), but a separate
// Electron profile (crews, session, preferences, single-instance
// lock) lets both apps be installed and run side by side without
// sharing or clobbering each other's state. Upstream Crew keeps
// its own "<appData>/crew" profile. Must run before app ready.
try {
  app.setPath("userData", path.join(app.getPath("appData"), "crewai-crows"));
} catch {
  // Fall back to Electron's default profile location.
}

// Linux window association: app_id/WM_CLASS must match the installed
// desktop entry (app.crewaicrows.desktop, StartupWMClass=app.crewaicrows)
// or the DE shows a generic icon for the running window. package.json
// desktopName normally covers this; set it explicitly before ready as
// well. This fork's name matches its own desktopName/appId
// (app.crewaicrows.desktop) so it does not borrow upstream Crew's
// window identity.
if (process.platform === "linux") {
  try {
    app.setDesktopName("app.crewaicrows");
  } catch {
    // Non-fatal: fall back to package.json desktopName derivation.
  }
}

const VDO_ORIGIN = "https://vdo.ninja";
const DEV_URL = process.env.CREW_DEV_URL || "";

// ---------------------------------------------------------------------------
// CLI flags (mirrors ElectronCapture: --pin, --width, --height, --x, --y)
// ---------------------------------------------------------------------------
function parseCli(argv) {
  const out = { pin: null, width: null, height: null, x: null, y: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const takeValue = (inline) => {
      if (inline !== undefined && inline !== "") return inline;
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) {
        i += 1;
        return next;
      }
      return null;
    };
    if (arg === "--pin" || arg === "-p") out.pin = true;
    else if (arg === "--no-pin") out.pin = false;
    else if (arg.startsWith("--width")) out.width = Number(takeValue(arg.split("=")[1]));
    else if (arg.startsWith("--height")) out.height = Number(takeValue(arg.split("=")[1]));
    else if (arg.startsWith("--x=") || arg === "--x") out.x = Number(takeValue(arg.split("=")[1]));
    else if (arg.startsWith("--y=") || arg === "--y") out.y = Number(takeValue(arg.split("=")[1]));
  }
  for (const key of ["width", "height", "x", "y"]) {
    if (out[key] !== null && !Number.isFinite(out[key])) out[key] = null;
  }
  return out;
}

const cli = parseCli(process.argv);

// ---------------------------------------------------------------------------
// Persisted pin preference (userData/window.json)
// ---------------------------------------------------------------------------
function stateFile() {
  return path.join(app.getPath("userData"), "window.json");
}

function loadPinnedPref() {
  try {
    const data = JSON.parse(fs.readFileSync(stateFile(), "utf8"));
    return typeof data.pinned === "boolean" ? data.pinned : null;
  } catch {
    return null;
  }
}

function savePinnedPref(pinned) {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(stateFile(), JSON.stringify({ pinned }), "utf8");
  } catch {
    // Non-fatal: pinning still works for this session.
  }
}

// ---------------------------------------------------------------------------
// Platform switches
// ---------------------------------------------------------------------------
// Let WebRTC audio autoplay without a prior user gesture in the embedded
// VDO.Ninja iframe (mirrors the iframe `allow="autoplay"` in web builds).
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
// Native platform by default (Wayland on Wayland sessions, X11 on X11
// sessions). Forcing X11 makes the window fail to map at all under some
// XWayland/KWin setups and can segfault-loop the GPU process (observed:
// "MESA-LOADER: failed to open dri ... Permission denied" + exit_code=139).
// Always-on-top via _NET_WM_STATE_ABOVE needs X11 under GNOME/mutter
// (native Wayland windows can't pin there), so CREW_OZONE=x11 opts back
// into X11 — with GPU accel disabled by default, per the crash above.
// Set CREW_ENABLE_GPU=1 to re-enable HW accel under forced X11.
if (process.platform === "linux" && process.env.CREW_OZONE) {
  app.commandLine.appendSwitch("ozone-platform", process.env.CREW_OZONE);
  if (
    process.env.CREW_OZONE === "x11" &&
    !process.env.CREW_ENABLE_GPU
  ) {
    app.commandLine.appendSwitch("disable-gpu");
  }
}

function resolveIcon() {
  if (app.isPackaged) return path.join(process.resourcesPath, "icon.png");
  return path.join(__dirname, "..", "build-resources", "icon.png");
}

// ---------------------------------------------------------------------------
// Media permissions: allow mic/camera/screenshare only for VDO.Ninja and
// our own app origin.
// ---------------------------------------------------------------------------
function isTrustedRequest(details) {
  const url = details.requestingUrl || details.url || "";
  if (url.startsWith("file://")) return true;
  try {
    return new URL(url).origin === VDO_ORIGIN;
  } catch {
    return false;
  }
}

let downloadHandlerInstalled = false;

function installDownloadHandler() {
  // session.defaultSession lives for the app's lifetime: a second
  // listener would stack a second save dialog on every download.
  if (downloadHandlerInstalled) return;
  downloadHandlerInstalled = true;
  session.defaultSession.on("will-download", (event, item) => {
    try {
      const itemUrl = item.getURL();
      if (
        !itemUrl.startsWith(VDO_ORIGIN) &&
        !itemUrl.startsWith("blob:") &&
        !itemUrl.startsWith("data:") &&
        !itemUrl.startsWith("file://")
      ) {
        event.preventDefault();
        return;
      }
      const filename = item.getFilename();
      console.log(`[crew] download requested: ${filename}`);
      const result = dialog.showSaveDialogSync({
        defaultPath: filename,
        filters: [
          { name: "Images", extensions: ["jpg", "jpeg", "png", "webp", "gif"] },
          { name: "All Files", extensions: ["*"] },
        ],
      });
      if (!result || !result.filePath) {
        event.preventDefault();
        return;
      }
      item.setSavePath(result.filePath);
    } catch {
      // A throwing download handler would surface as an uncaught
      // exception in the main process; cancel the download instead.
      event.preventDefault();
    }
  });
}

function installPermissionHandlers() {
  const ses = session.defaultSession;
  const allowed = new Set(["media", "display-capture"]);
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (permission === "notifications") {
      callback(true);
      return;
    }
    callback(allowed.has(permission) && isTrustedRequest(details || {}));
  });
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    if (permission === "notifications") return true;
    if (!allowed.has(permission)) return false;
    const url = (details && details.requestingUrl) || requestingOrigin || "";
    return isTrustedRequest({ requestingUrl: url });
  });
}

// ---------------------------------------------------------------------------
// Main window
// ---------------------------------------------------------------------------
let mainWindow = null;
let stageWindow = null;
let whisperIntake = null;
let cloudWhisperConfig = null;
let screenWindow = null;
let tray = null;
let mainPinned = false;
let stagePinned = true;

/**
 * Links that try to open a new window (chat links use target=_blank)
 * go to the user's default browser instead of spawning app windows.
 */
function installExternalLinkHandler(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) {
      void shell.openExternal(url).catch(() => {});
    }
    return { action: "deny" };
  });
}

function focusMainWindow() {
  // Called from tray/notification/second-instance callbacks: a throw
  // here is an uncaught exception in the main process, so never let a
  // half-destroyed window take the app down with it.
  try {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createMainWindow(mainPinned);
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } catch {
    // Window went away mid-focus; the next activation recreates it.
  }
}

function applyAlwaysOnTop(win, pinned) {
  try {
    win.setAlwaysOnTop(pinned, "screen-saver");
    win.setVisibleOnAllWorkspaces(pinned, { visibleOnFullScreen: true });
  } catch {
    // Not supported everywhere (e.g. some Linux WMs); always-on-top above
    // is the important part.
  }
}

/**
 * Send to a window's renderer without ever throwing: a window can be
 * destroyed (or its webContents torn down) between the caller's check
 * and the send. Returns true only when the message was handed off.
 */
function sendToWindow(win, channel, payload) {
  if (!win || win.isDestroyed()) return false;
  try {
    if (win.webContents.isDestroyed()) return false;
    win.webContents.send(channel, payload);
    return true;
  } catch {
    return false;
  }
}

function broadcastPinned(win, pinned, channel) {
  sendToWindow(win, channel, pinned);
}

function setMainPinned(pinned) {
  mainPinned = Boolean(pinned);
  savePinnedPref(mainPinned);
  if (mainWindow && !mainWindow.isDestroyed()) {
    applyAlwaysOnTop(mainWindow, mainPinned);
    broadcastPinned(mainWindow, mainPinned, "window:pinned-changed");
  }
  refreshTrayMenu();
  return mainPinned;
}

function createMainWindow(pinned) {
  mainPinned = pinned;
  const win = new BrowserWindow({
    title: "Crew Crow's",
    width: cli.width || 1180,
    height: cli.height || 760,
    ...(cli.x !== null ? { x: cli.x } : {}),
    ...(cli.y !== null ? { y: cli.y } : {}),
    minWidth: 760,
    minHeight: 520,
    icon: resolveIcon(),
    backgroundColor: "#14211c",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = win;

  applyAlwaysOnTop(win, mainPinned);
  installExternalLinkHandler(win);

  // Deliver a deep-link join code queued before this window loaded.
  // Bound to this window instance: a stale window finishing load after
  // a replacement was created must not flush (or steal) the code.
  win.webContents.once("did-finish-load", () => {
    if (pendingJoinCode && mainWindow === win) {
      const code = pendingJoinCode;
      if (sendToWindow(win, "crew:join-link", code)) {
        pendingJoinCode = null;
      }
    }
  });

  win.webContents.on("will-navigate", (event, url) => {
    const allowed =
      url.startsWith("file://") ||
      (DEV_URL !== "" && url.startsWith(DEV_URL));
    if (!allowed) event.preventDefault();
  });

  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) {
      win.show();
      win.focus();
    }
  });
  win.on("closed", () => {
    // Identity-checked: a replaced window closing late must not clear
    // the reference to its successor.
    if (mainWindow === win) mainWindow = null;
  });

  // A failed load (missing dist, dead dev server) rejects here; an
  // unhandled rejection would crash the main process.
  if (DEV_URL) {
    void win.loadURL(DEV_URL).catch(() => {});
  } else {
    void win
      .loadFile(path.join(__dirname, "..", "dist", "index.html"))
      .catch(() => {});
  }
  return win;
}

// ---------------------------------------------------------------------------
// Pop-out stage window: hosts the VDO.Ninja iframe on a local page so the
// main renderer can forward commands/events over IPC.
// ---------------------------------------------------------------------------
function createStageWindow(url, title) {
  if (stageWindow && !stageWindow.isDestroyed()) {
    stageWindow.focus();
    return stageWindow;
  }

  const win = new BrowserWindow({
    title: title ? `Crew Crow's · ${title}` : "Crew Crow's stage",
    width: 480,
    height: 300,
    minWidth: 220,
    minHeight: 140,
    frame: false,
    resizable: true,
    icon: resolveIcon(),
    backgroundColor: "#000000",
    webPreferences: {
      preload: path.join(__dirname, "stage-preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  stageWindow = win;

  applyAlwaysOnTop(win, stagePinned);
  installExternalLinkHandler(win);

  win.on("closed", () => {
    const isCurrent = stageWindow === win;
    if (isCurrent) stageWindow = null;
    // Notify the main renderer only when no replacement stage is
    // current. closeStageWindow detaches first, so a programmatic
    // close with no reopen still reports "stage:closed" (re-dock),
    // while a close+reopen (repop) must not let the stale window's
    // late "closed" clobber the new window or falsely re-dock.
    if (isCurrent || !stageWindow) {
      sendToWindow(mainWindow, "stage:closed");
    }
  });

  const page = path.join(__dirname, "stage.html");
  void win
    .loadFile(page, {
      search: `url=${encodeURIComponent(url)}`,
    })
    .catch(() => {});
  return win;
}

function closeStageWindow() {
  if (stageWindow && !stageWindow.isDestroyed()) {
    const win = stageWindow;
    // Detach before closing so an immediate reopen (repop awaits
    // closeStage, then openStage) creates a fresh window instead of
    // focusing the dying one; the stale "closed" is identity-guarded.
    stageWindow = null;
    try {
      win.close();
    } catch {
      // Window already gone.
    }
  } else {
    stageWindow = null;
  }
}

function createScreenWindow(url, title) {
  if (screenWindow && !screenWindow.isDestroyed()) {
    screenWindow.setTitle(title || "Crew screen share");
    void screenWindow.loadURL(url).catch(() => {});
    screenWindow.show();
    screenWindow.focus();
    return screenWindow;
  }
  const win = new BrowserWindow({
    title: title || "Crew screen share",
    width: 1280,
    height: 800,
    minWidth: 480,
    minHeight: 300,
    icon: resolveIcon(),
    backgroundColor: "#101814",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  screenWindow = win;
  installExternalLinkHandler(win);
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });
  win.on("closed", () => {
    if (screenWindow === win) screenWindow = null;
  });
  void win.loadURL(url).catch(() => {});
  return win;
}

function closeScreenWindow() {
  if (screenWindow && !screenWindow.isDestroyed()) {
    const win = screenWindow;
    screenWindow = null;
    try {
      win.close();
    } catch {
      // Window already gone.
    }
  } else {
    screenWindow = null;
  }
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
let ipcRegistered = false;

function registerIpc() {
  // ipcMain.handle throws on a duplicate channel registration.
  if (ipcRegistered) return;
  ipcRegistered = true;
  ipcMain.handle("window:focus", () => {
    focusMainWindow();
  });
  // Owner-only LAN whisper intake (external agents -> ElevenLabs speech).
  ipcMain.handle("whisper:intake:get", () => {
    if (!whisperIntake) {
      return { ok: false, error: "Whisper intake isn't ready yet." };
    }
    return whisperIntake.getConfig();
  });
  ipcMain.handle("whisper:intake:set", async (_event, args) => {
    if (!whisperIntake) {
      return { ok: false, error: "Whisper intake isn't ready yet." };
    }
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      return { ok: false, error: "Invalid whisper settings." };
    }
    return whisperIntake.setConfig({
      enabled: args.enabled === true,
      port: args.port,
    });
  });
  ipcMain.handle("whisper:intake:regenerate", () => {
    if (!whisperIntake) {
      return { ok: false, error: "Whisper intake isn't ready yet." };
    }
    return whisperIntake.regenerateToken();
  });
  ipcMain.handle("whisper:pending", () =>
    whisperIntake ? whisperIntake.getPending() : [],
  );
  ipcMain.handle("whisper:ack", (_event, id) =>
    whisperIntake ? whisperIntake.ack(typeof id === "string" ? id : "") : false,
  );
  // Per-room Cloudflare Worker whisper settings (URL + per-user token).
  ipcMain.handle("cloud-whisper:get", (_event, room) => {
    if (!cloudWhisperConfig) {
      return { ok: false, error: "Cloud whisper isn't ready yet." };
    }
    return cloudWhisperConfig.getConfig(typeof room === "string" ? room : "");
  });
  ipcMain.handle("cloud-whisper:set", (_event, room, opts) => {
    if (!cloudWhisperConfig) {
      return { ok: false, error: "Cloud whisper isn't ready yet." };
    }
    if (typeof room !== "string" || !opts || typeof opts !== "object") {
      return { ok: false, error: "Invalid cloud whisper settings." };
    }
    return cloudWhisperConfig.setConfig(room, {
      enabled: opts.enabled === true,
      url: typeof opts.url === "string" ? opts.url : "",
      token: typeof opts.token === "string" ? opts.token : "",
    });
  });
  // Native clipboard write for renderer copy buttons (file:// pages often
  // deny navigator.clipboard without a trusted gesture).
  ipcMain.handle("clipboard:write", (_event, text) => {
    if (typeof text !== "string" || text.length > 65536) return false;
    try {
      clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle("notify", (_event, opts) => {
    try {
      const n = new Notification({
        title: String(opts?.title || "Crew Crow's"),
        body: opts?.body ? String(opts.body) : undefined,
      });
      n.on("click", () => focusMainWindow());
      n.show();
    } catch {
      // Notifications are best-effort.
    }
  });
  // Per-device project bind (docs/git-sync-design.md P1): the picked
  // repo path lives ONLY in this profile's projectbinds.json, never in
  // renderer storage, invites, presence, or logs. The renderer gets a
  // display status (basename/branch/head/dirty/ahead/behind), no path.
  const bindsPath = () =>
    path.join(app.getPath("userData"), "projectbinds.json");
  const loadBinds = () => {
    try {
      const parsed = JSON.parse(fs.readFileSync(bindsPath(), "utf8"));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  };
  const saveBinds = (binds) => {
    try {
      const tmp = `${bindsPath()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(binds));
      fs.renameSync(tmp, bindsPath());
    } catch {
      // Persistence is best-effort (same posture as window.json).
    }
  };
  const validCrewId = (value) =>
    typeof value === "string" && value.length > 0 && value.length <= 128
      ? value
      : null;
  ipcMain.handle("project:pick", async (_event, crewIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const picked = dialog.showOpenDialogSync({
      properties: ["openDirectory"],
      title: "Choose this device's clone of the project repo",
    });
    if (!picked || picked.length === 0) return { ok: true, status: null };
    try {
      const status = await gitRunner.introspect(picked[0]);
      const binds = loadBinds();
      binds[crewId] = picked[0];
      saveBinds(binds);
      return { ok: true, status };
    } catch (err) {
      return { ok: false, error: err?.message || "Couldn't read that repo." };
    }
  });
  ipcMain.handle("project:status", async (_event, crewIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const repoPath = loadBinds()[crewId];
    if (!repoPath) return { ok: true, status: null };
    try {
      return { ok: true, status: await gitRunner.introspect(repoPath) };
    } catch (err) {
      return { ok: false, error: err?.message || "Couldn't read the bound repo." };
    }
  });
  // P2 stacked sync: fetch + ff/rebase of the bound clone only. Error
  // strings are fixed per code — raw git stderr (paths, credential
  // URLs, filenames) never reaches the renderer or logs.
  const SYNC_ERROR_MESSAGES = {
    dirty:
      "Uncommitted changes on this device — commit or stash them outside CrewAiCrows, then retry.",
    detached: "This clone is in detached HEAD — switch to a branch outside CrewAiCrows, then retry.",
    "no-upstream":
      "This branch has no upstream to sync from — set one up outside CrewAiCrows, then retry.",
    "in-progress":
      "A merge/rebase is already in progress in this clone — finish or abort it outside CrewAiCrows, then retry.",
    "fetch-failed":
      "Couldn't fetch from this repo's remote — check the connection and credentials outside the app.",
    "merge-failed": "The fast-forward update failed — nothing was overwritten.",
    "rebase-failed": "The stack replay failed and was rolled back — nothing was overwritten.",
    "git-missing": "git was not found on this device.",
    timeout: "git took too long to answer.",
    "not-a-repo": "The bound folder is no longer a repo root — bind it again.",
    "not-root": "The bound folder is no longer the repo root — bind it again.",
    "invalid-branch": "That branch doesn't exist in this repo.",
    "switch-failed":
      "Switching branches failed — the clone was left unchanged. Untracked files may collide; resolve outside CrewAiCrows and retry.",
  };
  ipcMain.handle("project:sync", async (_event, crewIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo sync." };
    const repoPath = loadBinds()[crewId];
    if (!repoPath) {
      return { ok: false, error: "No local repo bound on this device." };
    }
    try {
      const { outcome, status } = await gitRunner.syncRepo(repoPath);
      return { ok: true, outcome, status };
    } catch (err) {
      const code = typeof err?.code === "string" ? err.code : "";
      console.error(`[project:sync] ${code || "unknown"}`);
      return {
        ok: false,
        error: SYNC_ERROR_MESSAGES[code] || "Sync failed — nothing was overwritten.",
      };
    }
  });
  ipcMain.handle("project:branches", async (_event, crewIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const repoPath = loadBinds()[crewId];
    if (!repoPath) {
      return { ok: false, error: "No local repo bound on this device." };
    }
    try {
      const branches = await gitRunner.listBranches(repoPath);
      return { ok: true, branches };
    } catch (err) {
      const code = typeof err?.code === "string" ? err.code : "";
      console.error(`[project:branches] ${code || "unknown"}`);
      return {
        ok: false,
        error: SYNC_ERROR_MESSAGES[code] || "Couldn't list branches.",
      };
    }
  });
  ipcMain.handle("project:switch", async (_event, crewIdRaw, branchRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    if (
      typeof branchRaw !== "string" ||
      !branchRaw ||
      branchRaw.length > 128
    ) {
      return { ok: false, error: "Invalid branch." };
    }
    const repoPath = loadBinds()[crewId];
    if (!repoPath) {
      return { ok: false, error: "No local repo bound on this device." };
    }
    try {
      const { status } = await gitRunner.switchBranch(repoPath, branchRaw);
      return { ok: true, status };
    } catch (err) {
      const code = typeof err?.code === "string" ? err.code : "";
      console.error(`[project:switch] ${code || "unknown"}`);
      return {
        ok: false,
        error: SYNC_ERROR_MESSAGES[code] || "Switching branches failed.",
      };
    }
  });
  ipcMain.handle("project:unbind", async (_event, crewIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const binds = loadBinds();
    delete binds[crewId];
    saveBinds(binds);
    return { ok: true, status: null };
  });
  // Landing write surface (propose → verify → land): all ops resolve
  // the bound clone path main-side; the renderer never supplies a path,
  // URL, or shell command. Failures carry a stable `code` plus fixed
  // user-safe `error` copy (raw git stderr never escapes).
  const resolveBoundProject = (crewIdRaw, missingCrewMessage) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) {
      return {
        ok: false,
        code: "invalid-crew",
        error: missingCrewMessage || "Unknown crew for repo action.",
      };
    }
    const repoPath = loadBinds()[crewId];
    if (!repoPath) {
      return {
        ok: false,
        code: "not-bound",
        error: gitRunner.messageForCode("not-bound"),
      };
    }
    return { ok: true, repoPath };
  };
  const landingFailure = (label, err, fallback) => {
    const code =
      typeof err?.code === "string" && err.code ? err.code : "git-failed";
    console.error(`[${label}] ${code}`);
    return {
      ok: false,
      code,
      error: gitRunner.messageForCode(code, fallback),
    };
  };
  ipcMain.handle(
    "project:remote-branches",
    async (_event, crewIdRaw, remoteRaw) => {
      const bound = resolveBoundProject(crewIdRaw);
      if (!bound.ok) return bound;
      try {
        const remote =
          remoteRaw === undefined || remoteRaw === null || remoteRaw === ""
            ? "origin"
            : remoteRaw;
        const branches = await gitRunner.listRemoteBranches(
          bound.repoPath,
          remote,
        );
        return { ok: true, branches };
      } catch (err) {
        return landingFailure(
          "project:remote-branches",
          err,
          "Couldn't list remote branches.",
        );
      }
    },
  );
  ipcMain.handle(
    "project:fetch-ref",
    async (_event, crewIdRaw, remoteRaw, branchRaw) => {
      const bound = resolveBoundProject(crewIdRaw);
      if (!bound.ok) return bound;
      try {
        const result = await gitRunner.fetchRef(
          bound.repoPath,
          remoteRaw,
          branchRaw,
        );
        return { ok: true, ...result };
      } catch (err) {
        return landingFailure(
          "project:fetch-ref",
          err,
          "Couldn't fetch that branch.",
        );
      }
    },
  );
  ipcMain.handle(
    "project:push-topic",
    async (_event, crewIdRaw, remoteRaw, topicRaw) => {
      const bound = resolveBoundProject(crewIdRaw);
      if (!bound.ok) return bound;
      try {
        const result = await gitRunner.pushTopic(
          bound.repoPath,
          remoteRaw,
          topicRaw,
        );
        return { ok: true, ...result };
      } catch (err) {
        return landingFailure(
          "project:push-topic",
          err,
          "Couldn't push the topic branch.",
        );
      }
    },
  );
  ipcMain.handle(
    "project:diff-stat",
    async (_event, crewIdRaw, baseRaw, headRaw) => {
      const bound = resolveBoundProject(crewIdRaw);
      if (!bound.ok) return bound;
      try {
        const result = await gitRunner.diffStat(
          bound.repoPath,
          baseRaw,
          headRaw,
        );
        return { ok: true, ...result };
      } catch (err) {
        return landingFailure(
          "project:diff-stat",
          err,
          "Couldn't compute the diff summary.",
        );
      }
    },
  );
  ipcMain.handle(
    "project:commit-range",
    async (_event, crewIdRaw, baseRaw, headRaw) => {
      const bound = resolveBoundProject(crewIdRaw);
      if (!bound.ok) return bound;
      try {
        const commits = await gitRunner.commitRange(
          bound.repoPath,
          baseRaw,
          headRaw,
        );
        return { ok: true, commits };
      } catch (err) {
        return landingFailure(
          "project:commit-range",
          err,
          "Couldn't list commits in that range.",
        );
      }
    },
  );
  ipcMain.handle(
    "project:merge-tree-check",
    async (_event, crewIdRaw, topicRaw, trunkRaw) => {
      const bound = resolveBoundProject(crewIdRaw);
      if (!bound.ok) return bound;
      try {
        const result = await gitRunner.mergeTreeCheck(
          bound.repoPath,
          topicRaw,
          trunkRaw,
        );
        return { ok: true, ...result };
      } catch (err) {
        return landingFailure(
          "project:merge-tree-check",
          err,
          "Couldn't run the conflict check.",
        );
      }
    },
  );
  ipcMain.handle(
    "project:run-verify",
    async (_event, crewIdRaw, argvRaw, timeoutMsRaw, refRaw) => {
      const bound = resolveBoundProject(crewIdRaw);
      if (!bound.ok) return bound;
      let scratch = null;
      try {
        let cwd = bound.repoPath;
        if (typeof refRaw === "string" && refRaw) {
          scratch = await gitRunner.createScratchWorktree(
            bound.repoPath,
            "verify",
            refRaw,
          );
          cwd = scratch.path;
        }
        const result = await gitRunner.runVerify(cwd, argvRaw, timeoutMsRaw);
        return {
          ok: true,
          passed: result.ok,
          exitCode: result.exitCode,
          timedOut: result.timedOut,
          durationMs: result.durationMs,
          output: result.output,
          truncated: result.truncated,
        };
      } catch (err) {
        return landingFailure(
          "project:run-verify",
          err,
          "Couldn't run verify.",
        );
      } finally {
        if (scratch) {
          try {
            await gitRunner.removeScratchWorktree(bound.repoPath, scratch.path);
          } catch (err) {
            const code = typeof err?.code === "string" ? err.code : "unknown";
            console.error(`[project:run-verify:cleanup] ${code}`);
          }
        }
      }
    },
  );
  ipcMain.handle(
    "project:land",
    async (_event, crewIdRaw, remoteRaw, topicRaw, trunkRaw, expectedHeadRaw) => {
      const bound = resolveBoundProject(crewIdRaw);
      if (!bound.ok) return bound;
      try {
        const expectedHead =
          expectedHeadRaw === undefined ||
          expectedHeadRaw === null ||
          expectedHeadRaw === ""
            ? undefined
            : expectedHeadRaw;
        const result = await gitRunner.landTopic(
          bound.repoPath,
          remoteRaw,
          topicRaw,
          trunkRaw,
          expectedHead,
        );
        return { ...result, ok: true };
      } catch (err) {
        return landingFailure("project:land", err, "Landing failed.");
      }
    },
  );
  ipcMain.handle(
    "project:delete-remote-branch",
    async (_event, crewIdRaw, remoteRaw, topicRaw, trunkRaw) => {
      const bound = resolveBoundProject(crewIdRaw);
      if (!bound.ok) return bound;
      try {
        const trunk =
          trunkRaw === undefined || trunkRaw === null || trunkRaw === ""
            ? undefined
            : trunkRaw;
        const result = await gitRunner.deleteRemoteBranch(
          bound.repoPath,
          remoteRaw,
          topicRaw,
          trunk,
        );
        return { ok: true, ...result };
      } catch (err) {
        return landingFailure(
          "project:delete-remote-branch",
          err,
          "Couldn't delete that remote branch.",
        );
      }
    },
  );
  // Hotload builds v1 (docs/hotload-design.md): this device's main
  // process serves its OWN local copy of a designated build dir on
  // loopback (electron/hotloadServer.cjs). Designated dirs live ONLY
  // in userData/hotbuilds.json (same discipline as projectbinds.json);
  // the session token URL goes only to this device's renderer as the
  // hotload:start/pick return value — never logged/announced/stored.
  const hotDesignatedPath = () =>
    path.join(app.getPath("userData"), "hotbuilds.json");
  const loadHotDesignated = () => {
    try {
      const parsed = JSON.parse(fs.readFileSync(hotDesignatedPath(), "utf8"));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  };
  const saveHotDesignated = (designated) => {
    try {
      const tmp = `${hotDesignatedPath()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(designated));
      fs.renameSync(tmp, hotDesignatedPath());
    } catch {
      // Persistence is best-effort (same posture as projectbinds.json).
    }
  };
  const validHotSlug = (value) =>
    typeof value === "string" && hotloadServer.SLUG_RE.test(value)
      ? value
      : null;
  const MAX_HOT_SESSIONS = 4;
  const hotSessions = new Map(); // `${crewId}:${slug}` -> session entry
  app.on("before-quit", () => {
    for (const entry of hotSessions.values()) {
      try { entry.session.stop(); } catch { /* best effort */ }
    }
    hotSessions.clear();
  });
  // Resolve the local replica dir for a slug in main (the renderer
  // supplies only crewId+slug, or an explicit dir it picked): explicit
  // dir (validated under home / bound repo / userData, or the native
  // dialog result) → designated record → <bound repo>/crew-builds/<slug>
  // → ~/crew-builds/<slug>. Throws fixed user-safe messages only.
  async function resolveHotDir(crewId, slug, dirRaw, viaDialog) {
    const boundRepo = loadBinds()[crewId];
    if (typeof dirRaw === "string" && dirRaw) {
      if (!path.isAbsolute(dirRaw)) {
        throw new Error("Pick a build folder first.");
      }
      let real;
      try {
        real = await fs.promises.realpath(dirRaw);
      } catch {
        throw new Error("That build folder couldn't be read.");
      }
      if (!viaDialog) {
        const roots = [];
        for (const candidate of [os.homedir(), app.getPath("userData"), boundRepo]) {
          if (typeof candidate !== "string" || !candidate) continue;
          try { roots.push(await fs.promises.realpath(candidate)); } catch { /* skip */ }
        }
        const allowed = roots.some(
          (root) => real === root || real.startsWith(root + path.sep),
        );
        if (!allowed) {
          throw new Error(
            "Build folders must live in your home folder, the bound repo, or the app folder.",
          );
        }
      }
      return real;
    }
    const designatedDir = loadHotDesignated()[crewId]?.[slug];
    if (typeof designatedDir === "string" && designatedDir) return designatedDir;
    if (typeof boundRepo === "string" && boundRepo) {
      return path.join(boundRepo, "crew-builds", slug);
    }
    return path.join(os.homedir(), "crew-builds", slug);
  }
  function persistHotDesignated(crewId, slug, dir) {
    const designated = loadHotDesignated();
    if (!designated[crewId] || typeof designated[crewId] !== "object") {
      designated[crewId] = {};
    }
    designated[crewId][slug] = dir;
    saveHotDesignated(designated);
  }
  async function startHotSession(crewId, slug, dir) {
    const key = `${crewId}:${slug}`;
    const existing = hotSessions.get(key);
    if (existing) {
      try { existing.session.stop(); } catch { /* best effort */ }
      hotSessions.delete(key);
    }
    if (hotSessions.size >= MAX_HOT_SESSIONS) {
      throw new Error(
        `Too many hotload sessions on this device (max ${MAX_HOT_SESSIONS}) — stop one first.`,
      );
    }
    const session = new hotloadServer.HotSession(dir, {
      onChanged: ({ buildId, fileCount, totalBytes }) => {
        const entry = hotSessions.get(key);
        if (entry) {
          entry.buildId = buildId;
          entry.fileCount = fileCount;
          entry.totalBytes = totalBytes;
        }
        sendToWindow(mainWindow, "hot:changed", { crewId, slug, buildId });
      },
    });
    const started = await session.start();
    const entry = {
      session,
      crewId,
      slug,
      port: started.port,
      buildId: started.buildId,
      name: started.name,
      fileCount: started.fileCount,
      totalBytes: started.totalBytes,
      url: `http://127.0.0.1:${started.port}/hot/${session.token}/`,
    };
    hotSessions.set(key, entry);
    return entry;
  }
  const publicHotSession = (entry) => ({
    url: entry.url,
    buildId: entry.buildId,
    port: entry.port,
    name: entry.name,
    slug: entry.slug,
    fileCount: entry.fileCount,
    totalBytes: entry.totalBytes,
  });
  const hotFailure = (err, fallback) => ({
    ok: false,
    error: typeof err?.message === "string" && err.message ? err.message : fallback,
  });
  ipcMain.handle("hotload:pick", async (_event, crewIdRaw, slugRaw) => {
    const crewId = validCrewId(crewIdRaw);
    const slug = validHotSlug(slugRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for hotload." };
    if (!slug) return { ok: false, error: "Pick a valid topic slug first." };
    const picked = dialog.showOpenDialogSync({
      properties: ["openDirectory"],
      title: "Choose the build folder to hotload (needs index.html at its top)",
    });
    if (!picked || picked.length === 0) return { ok: true, session: null };
    try {
      const dir = await resolveHotDir(crewId, slug, picked[0], true);
      const entry = await startHotSession(crewId, slug, dir);
      persistHotDesignated(crewId, slug, dir);
      return { ok: true, session: publicHotSession(entry) };
    } catch (err) {
      return hotFailure(err, "Couldn't hotload that folder.");
    }
  });
  ipcMain.handle("hotload:start", async (_event, crewIdRaw, slugRaw, dirRaw) => {
    const crewId = validCrewId(crewIdRaw);
    const slug = validHotSlug(slugRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for hotload." };
    if (!slug) return { ok: false, error: "Pick a valid topic slug first." };
    if (typeof dirRaw === "string" && dirRaw.length > 4096) {
      return { ok: false, error: "Invalid build folder." };
    }
    try {
      const explicit = typeof dirRaw === "string" && dirRaw ? dirRaw : "";
      const dir = await resolveHotDir(crewId, slug, explicit, false);
      const entry = await startHotSession(crewId, slug, dir);
      if (explicit) persistHotDesignated(crewId, slug, dir);
      return { ok: true, session: publicHotSession(entry) };
    } catch (err) {
      return hotFailure(err, "Couldn't start the hotload preview.");
    }
  });
  ipcMain.handle("hotload:stop", async (_event, crewIdRaw, slugRaw) => {
    const crewId = validCrewId(crewIdRaw);
    const slug = validHotSlug(slugRaw);
    if (!crewId || !slug) return { ok: false, error: "Unknown hotload session." };
    const key = `${crewId}:${slug}`;
    const entry = hotSessions.get(key);
    if (entry) {
      try { entry.session.stop(); } catch { /* best effort */ }
      hotSessions.delete(key);
    }
    return { ok: true };
  });
  ipcMain.handle("hotload:hash", async (_event, crewIdRaw, slugRaw, dirRaw) => {
    const crewId = validCrewId(crewIdRaw);
    const slug = validHotSlug(slugRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for hotload." };
    if (!slug) return { ok: false, error: "Pick a valid topic slug first." };
    if (typeof dirRaw === "string" && dirRaw.length > 4096) {
      return { ok: false, error: "Invalid build folder." };
    }
    try {
      const explicit = typeof dirRaw === "string" && dirRaw ? dirRaw : "";
      const dir = await resolveHotDir(crewId, slug, explicit, false);
      const scan = await hotloadServer.scanDir(dir);
      return {
        ok: true,
        buildId: scan.buildId,
        name: scan.name,
        fileCount: scan.fileCount,
        totalBytes: scan.totalBytes,
      };
    } catch (err) {
      return hotFailure(err, "No local build copy found for that topic yet.");
    }
  });
  ipcMain.handle("hotload:status", async (_event, crewIdRaw, slugRaw) => {
    const crewId = validCrewId(crewIdRaw);
    const slug = validHotSlug(slugRaw);
    if (!crewId || !slug) {
      return { designated: false, active: false, name: null, buildId: null };
    }
    const designatedDir = loadHotDesignated()[crewId]?.[slug];
    const entry = hotSessions.get(`${crewId}:${slug}`);
    return {
      designated: typeof designatedDir === "string" && Boolean(designatedDir),
      active: Boolean(entry),
      name: entry ? entry.name : null,
      buildId: entry ? entry.buildId : null,
    };
  });
  ipcMain.handle("update:download", async () => {
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch {
      // Unsupported self-update target (deb/portable): send the user to
      // this fork's own release page instead of failing silently. This
      // fork ships no publish feed (UPDATE_RELEASES_URL is null), so
      // this is a no-op that simply reports failure to the renderer,
      // which clears its update banner/busy state.
      if (UPDATE_RELEASES_URL) {
        await shell.openExternal(UPDATE_RELEASES_URL).catch(() => {});
      }
      return { ok: false };
    }
  });
  ipcMain.handle("update:openReleases", async () => {
    // No releases page is configured for this fork (see
    // UPDATE_RELEASES_URL below): never send users to upstream Crew's
    // releases, which would "update" them onto a different app.
    if (!UPDATE_RELEASES_URL) return;
    await shell.openExternal(UPDATE_RELEASES_URL).catch(() => {});
  });
  ipcMain.handle("update:quitAndInstall", () => {
    if (!updateDownloadedVersion) return;
    try {
      autoUpdater.quitAndInstall();
    } catch {
      // Update no longer installable; renderer keeps its banner state.
    }
  });
  ipcMain.handle("window:isPinned", () => mainPinned);
  ipcMain.handle("window:setPinned", (_event, pinned) => setMainPinned(pinned));

  ipcMain.handle("stage:isPinned", () => stagePinned);
  ipcMain.handle("stage:setPinned", (_event, pinned) => {
    stagePinned = Boolean(pinned);
    if (stageWindow && !stageWindow.isDestroyed()) {
      applyAlwaysOnTop(stageWindow, stagePinned);
      broadcastPinned(stageWindow, stagePinned, "stage:pinned-changed");
    }
    return stagePinned;
  });

  ipcMain.handle("stage:open", (_event, opts) => {
    const url = opts && typeof opts.url === "string" ? opts.url : "";
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (parsed.origin !== VDO_ORIGIN) return false;
    try {
      createStageWindow(url, typeof opts.title === "string" ? opts.title : "");
    } catch {
      return false;
    }
    return true;
  });

  ipcMain.handle("stage:close", () => {
    closeStageWindow();
  });
  ipcMain.handle("stage:isOpen", () => Boolean(stageWindow && !stageWindow.isDestroyed()));

  // Bigger pop-out window for a screen-share view (view-only VDO URL).
  ipcMain.handle("screen-window:open", (_event, opts) => {
    const url = opts && typeof opts.url === "string" ? opts.url : "";
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (parsed.origin !== VDO_ORIGIN || url.length > 4096) return false;
    try {
      createScreenWindow(
        url,
        typeof opts.title === "string"
          ? opts.title.slice(0, 80)
          : "Crew screen share",
      );
    } catch {
      return false;
    }
    return true;
  });
  ipcMain.handle("screen-window:close", () => {
    closeScreenWindow();
  });

  ipcMain.on("stage:close-window", () => {
    closeStageWindow();
  });

  // Main renderer -> stage page: VDO iframe-API commands.
  ipcMain.on("stage:command", (_event, message) => {
    if (message && typeof message === "object") {
      sendToWindow(stageWindow, "stage:command", message);
    }
  });

  // Stage page -> main renderer: VDO events forwarded from its iframe.
  ipcMain.on("stage:event-forward", (_event, payload) => {
    if (payload && typeof payload === "object") {
      sendToWindow(mainWindow, "stage:event", payload);
    }
  });

  // CORS-proof fetch proxy for connection probes / model lists: the
  // renderer fetch is CORS-bound against LAN servers (LM Studio,
  // OpenCode), the main process is not. Explicit-click only (Settings
  // Test / Fetch models) — never called on load or by timers. Strict
  // validation, fixed coded errors only (never a stack or upstream
  // body detail) so nothing sensitive crosses back to the renderer.
  const NET_FETCH_MAX_BODY = 256 * 1024;
  // 12 MB: base64 image replies (Gemini image generation) exceed 1 MB.
  const NET_FETCH_MAX_RESPONSE = 12 * 1024 * 1024;
  const NET_FETCH_MAX_HEADERS = 32;
  const NET_FETCH_HEADER_NAME = /^[A-Za-z0-9-]+$/;
  ipcMain.handle("net:fetch", async (_event, args) => {
    const codedError = (code) => {
      const err = new Error(code);
      err.code = code;
      return err;
    };
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      throw codedError("net:bad-args");
    }
    const { url, method, headers, body, timeoutMs } = args;
    const responseType = args.responseType === "base64" ? "base64" : "text";
    if (typeof url !== "string" || !url || url.length > 2048) {
      throw codedError("net:bad-url");
    }
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw codedError("net:bad-url");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw codedError("net:bad-url");
    }
    if (method !== "GET" && method !== "POST") {
      throw codedError("net:bad-method");
    }
    const cleanHeaders = {};
    if (headers !== undefined) {
      if (!headers || typeof headers !== "object" || Array.isArray(headers)) {
        throw codedError("net:bad-headers");
      }
      const entries = Object.entries(headers);
      if (entries.length > NET_FETCH_MAX_HEADERS) {
        throw codedError("net:bad-headers");
      }
      for (const [key, value] of entries) {
        if (
          key.length > 64 ||
          !NET_FETCH_HEADER_NAME.test(key) ||
          typeof value !== "string" ||
          value.length > 512 ||
          /[\r\n]/.test(value)
        ) {
          throw codedError("net:bad-headers");
        }
        cleanHeaders[key] = value;
      }
    }
    if (body !== undefined) {
      if (typeof body !== "string" || body.length > NET_FETCH_MAX_BODY) {
        throw codedError("net:body-too-large");
      }
    }
    const timeout =
      Number.isInteger(timeoutMs) && timeoutMs >= 100 && timeoutMs <= 180000
        ? timeoutMs
        : 15000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const { net } = require("electron");
      const res = await net.fetch(parsed.href, {
        method,
        headers: cleanHeaders,
        ...(method === "POST" && typeof body === "string" ? { body } : {}),
        signal: controller.signal,
      });
      let bodyText = "";
      let bodyBase64;
      let truncated = false;
      if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const chunks = [];
        let total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (total + value.byteLength > NET_FETCH_MAX_RESPONSE) {
            const room = NET_FETCH_MAX_RESPONSE - total;
            if (room > 0) chunks.push(value.slice(0, room));
            truncated = true;
            try {
              await reader.cancel();
            } catch {
              // Reader already closed; the capped body is what we return.
            }
            break;
          }
          chunks.push(value);
          total += value.byteLength;
        }
        const all = new Uint8Array(
          chunks.reduce((sum, c) => sum + c.byteLength, 0),
        );
        let offset = 0;
        for (const chunk of chunks) {
          all.set(chunk, offset);
          offset += chunk.byteLength;
        }
        if (responseType === "base64") {
          bodyBase64 = Buffer.from(all).toString("base64");
        } else {
          bodyText = new TextDecoder().decode(all);
        }
      } else if (responseType === "base64") {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength > NET_FETCH_MAX_RESPONSE) {
          bodyBase64 = buf.subarray(0, NET_FETCH_MAX_RESPONSE).toString("base64");
          truncated = true;
        } else {
          bodyBase64 = buf.toString("base64");
        }
      } else {
        const text = await res.text();
        if (text.length > NET_FETCH_MAX_RESPONSE) {
          bodyText = text.slice(0, NET_FETCH_MAX_RESPONSE);
          truncated = true;
        } else {
          bodyText = text;
        }
      }
      // Safe subset of response headers (MCP needs Mcp-Session-Id;
      // content-type/location are generally useful). Never cookies.
      const headerSubset = {};
      for (const key of ["content-type", "mcp-session-id", "location"]) {
        const value = res.headers.get(key);
        if (value) headerSubset[key] = value;
      }
      return {
        status: res.status,
        bodyText,
        ...(bodyBase64 !== undefined ? { bodyBase64 } : {}),
        truncated,
        headers: headerSubset,
      };
    } catch {
      if (controller.signal.aborted) throw codedError("net:timeout");
      throw codedError("net:network");
    } finally {
      clearTimeout(timer);
    }
  });

  // Local stdio MCP server (explicit Test/call click only): command is
  // tokenized and spawned without a shell in mcpStdio.cjs; child is
  // always cleaned up. Narrow results only — no raw stderr/stdout.
  ipcMain.handle("mcp:stdio-tools", async (_event, args) => {
    try {
      const command =
        args && typeof args === "object" && typeof args.command === "string"
          ? args.command
          : "";
      const timeoutMs =
        args && typeof args === "object" ? args.timeoutMs : undefined;
      return await mcpStdio.listTools(command, timeoutMs);
    } catch {
      return {
        ok: false,
        error: "stdio — couldn't run the local MCP server.",
      };
    }
  });
  ipcMain.handle("mcp:stdio-call", async (_event, args) => {
    try {
      const obj = args && typeof args === "object" ? args : {};
      const command = typeof obj.command === "string" ? obj.command : "";
      const name = typeof obj.name === "string" ? obj.name : "";
      const callArgs =
        obj.arguments && typeof obj.arguments === "object" && !Array.isArray(obj.arguments)
          ? obj.arguments
          : {};
      const timeoutMs = obj.timeoutMs;
      return await mcpStdio.callTool(command, name, callArgs, timeoutMs);
    } catch {
      return {
        ok: false,
        error: "stdio — couldn't call that tool on the local MCP server.",
      };
    }
  });

  // Connection-secret sealing via Electron safeStorage (synchronous IPC so
  // renderer getSecret keeps its sync API). Seal sends the plaintext
  // renderer->main only to be encrypted; unseal returns plaintext for the
  // renderer's in-memory use; only sealed ciphertext is persisted at rest.
  // Secret values are never logged; strict validation and fixed null on
  // failure/unavailability.
  const SECRET_IPC_MAX_PLAIN = 2048;
  const SECRET_IPC_MAX_SEALED = 8192;
  const SECRET_SEALED_B64_RE = /^[A-Za-z0-9+/]+=*$/;
  ipcMain.on("secret:seal", (event, plain) => {
    try {
      if (
        typeof plain !== "string" ||
        plain.length === 0 ||
        plain.length > SECRET_IPC_MAX_PLAIN ||
        !safeStorage.isEncryptionAvailable()
      ) {
        event.returnValue = null;
        return;
      }
      const encrypted = safeStorage.encryptString(plain);
      event.returnValue = Buffer.isBuffer(encrypted)
        ? encrypted.toString("base64")
        : null;
    } catch {
      event.returnValue = null;
    }
  });
  ipcMain.on("secret:unseal", (event, sealed) => {
    try {
      if (
        typeof sealed !== "string" ||
        !sealed ||
        sealed.length > SECRET_IPC_MAX_SEALED ||
        sealed.length % 4 !== 0 ||
        !SECRET_SEALED_B64_RE.test(sealed) ||
        !safeStorage.isEncryptionAvailable()
      ) {
        event.returnValue = null;
        return;
      }
      const buf = Buffer.from(sealed, "base64");
      if (buf.length === 0) {
        event.returnValue = null;
        return;
      }
      const plain = safeStorage.decryptString(buf);
      event.returnValue =
        typeof plain === "string" &&
        plain.length > 0 &&
        plain.length <= SECRET_IPC_MAX_PLAIN
          ? plain
          : null;
    } catch {
      event.returnValue = null;
    }
  });
}

// ---------------------------------------------------------------------------
// Tray icon: reliable way back to the window if it gets minimized/lost
// (GNOME/XWayland can fail to restore focus via the dock icon).
// ---------------------------------------------------------------------------
function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show Crew Crow's", click: () => focusMainWindow() },
      {
        label: "Pin on top",
        type: "checkbox",
        checked: mainPinned,
        click: (item) => setMainPinned(item.checked),
      },
      { type: "separator" },
      { label: "Quit Crew Crow's", click: () => app.quit() },
    ]),
  );
}

function resolveTrayIcon() {
  const name = "tray.png";
  return app.isPackaged
    ? path.join(process.resourcesPath, name)
    : path.join(__dirname, "..", "build-resources", name);
}

function createTray() {
  // Overwriting a live tray would orphan its icon (unreachable, never
  // destroyed); reuse the existing one instead.
  if (tray && !tray.isDestroyed()) return;
  try {
    tray = new Tray(nativeImage.createFromPath(resolveTrayIcon()));
    tray.setToolTip("Crew Crow's");
    tray.on("click", () => focusMainWindow());
    refreshTrayMenu();
  } catch {
    tray = null; // No systray available (e.g. headless) — app still works.
  }
}

// ---------------------------------------------------------------------------
// Auto-updates (GitHub Releases via electron-updater; packaged builds only)
// ---------------------------------------------------------------------------
// No auto-update feed for this fork: package.json carries no
// `build.publish` block, so there is deliberately no releases URL
// to point users at (the upstream repo's releases are a different
// app with a different appId/profile and must never be offered as
// an update here). Null is the safe state: setupAutoUpdates returns
// early (no feed checks, no error broadcasts), update:download
// reports { ok: false } without opening anything, and
// update:openReleases is a no-op. Re-enable only by adding a
// `build.publish` feed for this fork's own repo AND setting this
// URL to that repo's releases page.
const UPDATE_RELEASES_URL = null;
let updateDownloadedVersion = null;
let autoUpdateTimer = null;
let autoUpdateInterval = null;
let autoUpdatesInstalled = false;

function broadcastUpdate(payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    sendToWindow(win, "crew-update", payload);
  }
}

function majorOf(version) {
  const match = String(version || "").match(/^(\d+)/);
  return match ? Number(match[1]) : null;
}

function setupAutoUpdates() {
  // One set of updater listeners/timers per process: re-registering
  // would duplicate broadcasts and background downloads.
  if (!app.isPackaged || autoUpdatesInstalled) return;
  // Fail safe with no publish feed configured (this fork): without
  // `build.publish`, electron-updater has no feed to check and every
  // check would just error. Skip registering listeners/timers
  // entirely instead of error-broadcasting on a timer.
  if (!UPDATE_RELEASES_URL) return;
  autoUpdatesInstalled = true;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on("update-available", (info) => {
    const currentMajor = majorOf(app.getVersion());
    const nextMajor = majorOf(info.version);
    const isMajorJump =
      currentMajor !== null && nextMajor !== null && nextMajor !== currentMajor;
    broadcastUpdate({
      type: "available",
      version: info.version,
      major: isMajorJump,
    });
    // Respect release kinds: patch/minor updates within the same major
    // download quietly in the background (banner then offers
    // restart-to-install); a major jump stays manual via the
    // releases page instead of auto-downloading.
    if (!isMajorJump) {
      void autoUpdater.downloadUpdate().catch(() => {});
    }
  });
  autoUpdater.on("update-downloaded", (info) => {
    updateDownloadedVersion = info.version;
    broadcastUpdate({ type: "downloaded", version: info.version });
  });
  // Silent by design: offline, dev feeds, and the pre-first-release
  // window (no GitHub release yet) must never surface an error. We
  // only notify the renderer so a stuck "Downloading…" resets.
  autoUpdater.on("error", () => {
    broadcastUpdate({ type: "error", version: app.getVersion() });
  });
  const check = () => {
    void autoUpdater.checkForUpdates().catch(() => {});
  };
  autoUpdateTimer = setTimeout(check, 8000);
  autoUpdateTimer.unref?.();
  autoUpdateInterval = setInterval(check, 60 * 60 * 1000);
  autoUpdateInterval.unref?.();
}

function stopAutoUpdates() {
  if (autoUpdateTimer) clearTimeout(autoUpdateTimer);
  if (autoUpdateInterval) clearInterval(autoUpdateInterval);
  autoUpdateTimer = null;
  autoUpdateInterval = null;
}

// ---------------------------------------------------------------------------
// crew:// deep links (OS protocol -> renderer invite import)
// Strict mirror of parseCrewDeepLink in src/lib/crews.ts — keep in sync.
// Anything unparseable is ignored silently; codes are never logged.
// ---------------------------------------------------------------------------
const CREW_DEEP_LINK_MAX_LENGTH = 4096;
let pendingJoinCode = null;

function crewCodeFromDeepLink(input) {
  if (
    typeof input !== "string" ||
    input.length === 0 ||
    input.length > CREW_DEEP_LINK_MAX_LENGTH ||
    input !== input.trim() ||
    !input.startsWith("crew://")
  ) {
    return null;
  }
  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "crew:" || url.hostname !== "join") return null;
  if (url.search || url.hash) return null;
  const match = url.pathname.match(/^\/([^/]+)$/)?.[1];
  if (!match || !/^crew1\.[A-Za-z0-9_-]+$/.test(match)) return null;
  return match;
}

function forwardCrewJoinCode(code) {
  pendingJoinCode = code;
  // Main window only: the renderer that owns crews/state. The pop-out
  // stage window never receives invite codes.
  let loaded = false;
  try {
    loaded =
      Boolean(mainWindow) &&
      !mainWindow.isDestroyed() &&
      !mainWindow.webContents.isLoading();
  } catch {
    loaded = false; // webContents already torn down; stay queued.
  }
  if (loaded) {
    // Clear only on a successful handoff: if the send fails (window
    // torn down mid-delivery) the code stays queued for the next
    // window's did-finish-load instead of being lost or crashing
    // the second-instance/open-url caller.
    if (sendToWindow(mainWindow, "crew:join-link", code)) {
      pendingJoinCode = null;
    }
  }
}

function scanArgvForJoinCode(argv) {
  for (const arg of argv) {
    const code = crewCodeFromDeepLink(arg);
    if (code) {
      forwardCrewJoinCode(code);
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    scanArgvForJoinCode(argv);
    const second = parseCli(argv);
    if (second.pin === true) {
      setMainPinned(true);
    }
    focusMainWindow();
  });

  app.on("open-url", (event, url) => {
    event.preventDefault();
    const code = crewCodeFromDeepLink(url);
    if (code) forwardCrewJoinCode(code);
  });

  void app.whenReady().then(() => {
    installPermissionHandlers();
    installDownloadHandler();
    registerIpc();
    try {
      whisperIntake = createWhisperIntake({
        userDataDir: app.getPath("userData"),
        sendToRenderer: (job) => sendToWindow(mainWindow, "whisper:job", job),
      });
      void whisperIntake.start().catch(() => {});
    } catch {
      whisperIntake = null;
    }
    try {
      cloudWhisperConfig = createCloudWhisperConfig({
        userDataDir: app.getPath("userData"),
      });
    } catch {
      cloudWhisperConfig = null;
    }
    const initialPinned = cli.pin !== null ? cli.pin : loadPinnedPref() ?? false;
    createMainWindow(initialPinned);
    createTray();
    setupAutoUpdates();
    if (app.isPackaged) {
      try {
        app.setAsDefaultProtocolClient("crew");
      } catch {
        // Registration is best-effort (OS may deny or already own it).
      }
    }
    // Cold start via crew:// URL in argv (queued until the window loads).
    scanArgvForJoinCode(process.argv);

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow(mainPinned);
      }
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("will-quit", () => {
    stopAutoUpdates();
    if (whisperIntake) void whisperIntake.stop().catch(() => {});
    if (tray && !tray.isDestroyed()) tray.destroy();
    tray = null;
  });
}
