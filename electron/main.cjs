const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, ipcMain, session } = require("electron");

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
// Always-on-top (_NET_WM_STATE_ABOVE) is only honored for X11/XWayland
// windows; force X11 on Linux/Wayland unless the user opted out.
if (process.platform === "linux" && !process.env.CREW_OZONE) {
  app.commandLine.appendSwitch("ozone-platform", "x11");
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

function installPermissionHandlers() {
  const ses = session.defaultSession;
  const allowed = new Set(["media", "display-capture"]);
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(allowed.has(permission) && isTrustedRequest(details || {}));
  });
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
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
let mainPinned = false;
let stagePinned = true;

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

function createMainWindow(pinned) {
  mainPinned = pinned;
  mainWindow = new BrowserWindow({
    title: "Crew",
    width: cli.width || 1280,
    height: cli.height || 800,
    ...(cli.x !== null ? { x: cli.x } : {}),
    ...(cli.y !== null ? { y: cli.y } : {}),
    minWidth: 880,
    minHeight: 560,
    icon: resolveIcon(),
    backgroundColor: "#0c1412",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  applyAlwaysOnTop(mainWindow, mainPinned);

  mainWindow.once("ready-to-show", () => mainWindow.show());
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
    title: title ? `Crew · ${title}` : "Crew stage",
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
    },
  });

  applyAlwaysOnTop(stageWindow, stagePinned);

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
  ipcMain.handle("window:isPinned", () => mainPinned);
  ipcMain.handle("window:setPinned", (_event, pinned) => {
    mainPinned = Boolean(pinned);
    savePinnedPref(mainPinned);
    if (mainWindow && !mainWindow.isDestroyed()) {
      applyAlwaysOnTop(mainWindow, mainPinned);
      broadcastPinned(mainWindow, mainPinned, "window:pinned-changed");
    }
    return mainPinned;
  });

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
// Boot
// ---------------------------------------------------------------------------
const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const second = parseCli(argv);
    if (second.pin === true && mainWindow && !mainWindow.isDestroyed()) {
      mainPinned = true;
      savePinnedPref(true);
      applyAlwaysOnTop(mainWindow, true);
      broadcastPinned(mainWindow, true, "window:pinned-changed");
    }
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  void app.whenReady().then(() => {
    installPermissionHandlers();
    registerIpc();
    const initialPinned = cli.pin !== null ? cli.pin : loadPinnedPref() ?? false;
    createMainWindow(initialPinned);

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow(mainPinned);
      }
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
