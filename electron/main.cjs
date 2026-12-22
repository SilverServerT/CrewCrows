const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, Tray, session, shell } = require("electron");
const { autoUpdater } = require("electron-updater");

// Pin the profile directory explicitly: launching via
// `electron electron/main.cjs` otherwise defaults the app name to
// "Electron" (~/.config/Electron) while packaged builds use the
// package name (~/.config/crew) — splitting the user's crews/session
// across two profiles. Must run before app ready.
try {
  app.setPath("userData", path.join(app.getPath("appData"), "crew"));
} catch {
  // Fall back to Electron's default profile location.
}

// Linux window association: app_id/WM_CLASS must match the installed
// desktop entry (app.crew.desktop, StartupWMClass=app.crew) or the DE
// shows a generic icon for the running window. package.json desktopName
// normally covers this; set it explicitly before ready as well.
if (process.platform === "linux") {
  try {
    app.setDesktopName("app.crew");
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

function installDownloadHandler() {
  session.defaultSession.on("will-download", (event, item) => {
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
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow(mainPinned);
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function applyAlwaysOnTop(win, pinned) {
  win.setAlwaysOnTop(pinned, "screen-saver");
  try {
    win.setVisibleOnAllWorkspaces(pinned, { visibleOnFullScreen: true });
  } catch {
    // Not supported everywhere (e.g. some Linux WMs); always-on-top above
    // is the important part.
  }
}

function broadcastPinned(win, pinned, channel) {
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, pinned);
  }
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
  mainWindow = new BrowserWindow({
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

  applyAlwaysOnTop(mainWindow, mainPinned);
  installExternalLinkHandler(mainWindow);

  // Deliver a deep-link join code queued before this window loaded.
  mainWindow.webContents.once("did-finish-load", () => {
    if (pendingJoinCode && !mainWindow.isDestroyed()) {
      const code = pendingJoinCode;
      pendingJoinCode = null;
      mainWindow.webContents.send("crew:join-link", code);
    }
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    const allowed =
      url.startsWith("file://") ||
      (DEV_URL !== "" && url.startsWith(DEV_URL));
    if (!allowed) event.preventDefault();
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
    mainWindow.focus();
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  if (DEV_URL) {
    void mainWindow.loadURL(DEV_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
  return mainWindow;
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

  stageWindow = new BrowserWindow({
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

  applyAlwaysOnTop(stageWindow, stagePinned);
  installExternalLinkHandler(stageWindow);

  stageWindow.on("closed", () => {
    stageWindow = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("stage:closed");
    }
  });

  const page = path.join(__dirname, "stage.html");
  void stageWindow.loadFile(page, {
    search: `url=${encodeURIComponent(url)}`,
  });
  return stageWindow;
}

function closeStageWindow() {
  if (stageWindow && !stageWindow.isDestroyed()) {
    stageWindow.close();
  }
  stageWindow = null;
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
function registerIpc() {
  ipcMain.handle("window:focus", () => {
    focusMainWindow();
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
  ipcMain.handle("update:download", async () => {
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch {
      // Unsupported self-update target (deb/portable): send the user to
      // the GitHub release page instead of failing silently.
      await shell.openExternal(UPDATE_RELEASES_URL).catch(() => {});
      return { ok: false };
    }
  });
  ipcMain.handle("update:openReleases", async () => {
    await shell.openExternal(UPDATE_RELEASES_URL).catch(() => {});
  });
  ipcMain.handle("update:quitAndInstall", () => {
    if (updateDownloadedVersion) autoUpdater.quitAndInstall();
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
    createStageWindow(url, typeof opts.title === "string" ? opts.title : "");
    return true;
  });

  ipcMain.handle("stage:close", () => {
    closeStageWindow();
  });
  ipcMain.handle("stage:isOpen", () => Boolean(stageWindow && !stageWindow.isDestroyed()));

  ipcMain.on("stage:close-window", () => {
    closeStageWindow();
  });

  // Main renderer -> stage page: VDO iframe-API commands.
  ipcMain.on("stage:command", (_event, message) => {
    if (stageWindow && !stageWindow.isDestroyed() && message && typeof message === "object") {
      stageWindow.webContents.send("stage:command", message);
    }
  });

  // Stage page -> main renderer: VDO events forwarded from its iframe.
  ipcMain.on("stage:event-forward", (_event, payload) => {
    if (mainWindow && !mainWindow.isDestroyed() && payload && typeof payload === "object") {
      mainWindow.webContents.send("stage:event", payload);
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
const UPDATE_RELEASES_URL =
  "https://github.com/SilverServerT/crew-crows/releases/latest";
let updateDownloadedVersion = null;

function broadcastUpdate(payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("crew-update", payload);
  }
}

function majorOf(version) {
  const match = String(version || "").match(/^(\d+)/);
  return match ? Number(match[1]) : null;
}

function setupAutoUpdates() {
  if (!app.isPackaged) return;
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
  setTimeout(check, 8000).unref?.();
  setInterval(check, 60 * 60 * 1000).unref?.();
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
  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    !mainWindow.webContents.isLoading()
  ) {
    mainWindow.webContents.send("crew:join-link", code);
    pendingJoinCode = null;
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
    if (tray && !tray.isDestroyed()) tray.destroy();
    tray = null;
  });
}
