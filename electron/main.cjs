const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, protocol, safeStorage, Tray, session, shell } = require("electron");
const { autoUpdater } = require("electron-updater");
const gitRunner = require("./gitRunner.cjs");
const imagePush = require("./imagePush.cjs");
const verifyPackages = require("./verifyPackages.cjs");
const { createUpdateCheck } = require("./updateCheck.cjs");
const { createMicShortcut } = require("./micShortcut.cjs");
const {
  createClickWatch,
  createScreenShare,
  systemPicksSource,
} = require("./screenShare.cjs");
const hotloadServer = require("./hotloadServer.cjs");
const mcpStdio = require("./mcpStdio.cjs");
const { createClaudeCode } = require("./claudeCode.cjs");
const { createPermissionRules } = require("./mediaPermissions.cjs");
const { createDirectoryPicker } = require("./directoryPicker.cjs");
const { createWhisperIntake } = require("./whisperIntake.cjs");
const { createCloudWhisperConfig } = require("./cloudWhisperConfig.cjs");
const chatImageStore = require("./chatImageStore.cjs");
const buildRoom = require("./buildRoom.cjs");
const projectSetup = require("./projectSetup.cjs");
const newProject = require("./newProject.cjs");
const skillLibrary = require("./skillLibrary.cjs");
const netHeaders = require("./netHeaders.cjs");
const commandApproval = require("./commandApproval.cjs");
const landingGateModule = require("./landingGate.cjs");
const {
  repoKeyFor,
  repoCommandKey,
  createRepoGuard,
} = require("./repoApprovals.cjs");
const {
  MAX_STAGE_URL_LENGTH,
  MAX_SCREEN_URL_LENGTH,
  isAllowedVdoUrl,
} = require("./stageUrl.cjs");

// Privileged custom scheme for locally persisted chat images. Registered
// before app ready so <img src="crew-image://..."> and fetch() work from
// both the file:// build and the Vite dev server.
protocol.registerSchemesAsPrivileged([
  {
    scheme: chatImageStore.SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);
const os = require("node:os");
const { fileURLToPath } = require("node:url");

// Pin the profile directory explicitly: launching via
// `electron electron/main.cjs` otherwise defaults the app name to
// "Electron" (~/.config/Electron) while packaged builds use the
// package name (~/.config/crew-crows / final profile ~/.config/crewcrows) — splitting the user's
// crews/session across two profiles. This fork deliberately uses
// its own profile ("crewcrows", ~/.config/crewcrows): it
// shares the `crew://` protocol and the crew invite format with
// upstream Crew (see docs/agent-contract.md), but a separate
// Electron profile (crews, session, preferences, single-instance
// lock) lets both apps be installed and run side by side without
// sharing or clobbering each other's state. Upstream Crew keeps
// its own "<appData>/crew" profile. Must run before app ready.
try {
  app.setPath("userData", path.join(app.getPath("appData"), "crewcrows"));
} catch {
  // Fall back to Electron's default profile location.
}

// Linux window association: app_id/WM_CLASS must match the installed
// desktop entry (app.crewcrows.desktop, StartupWMClass=app.crewcrows)
// or the DE shows a generic icon for the running window. package.json
// desktopName normally covers this; set it explicitly before ready as
// well. This fork's name matches its own desktopName/appId
// (app.crewcrows.desktop) so it does not borrow upstream Crew's
// window identity.
if (process.platform === "linux") {
  try {
    app.setDesktopName("app.crewcrows");
  } catch {
    // Non-fatal: fall back to package.json desktopName derivation.
  }
}

const VDO_ORIGIN = "https://vdo.ninja";
const DEV_URL = process.env.CREW_DEV_URL || "";
const APP_DIST_ROOT = path.resolve(__dirname, "..", "dist");

function isAppFileUrl(raw) {
  if (typeof raw !== "string" || !raw.startsWith("file://")) return false;
  try {
    const filePath = path.resolve(fileURLToPath(raw));
    return (
      filePath === APP_DIST_ROOT ||
      filePath.startsWith(APP_DIST_ROOT + path.sep)
    );
  } catch {
    return false;
  }
}

function isStagePageUrl(raw) {
  if (typeof raw !== "string" || !raw.startsWith("file://")) return false;
  try {
    const filePath = path.resolve(fileURLToPath(raw));
    return filePath === path.resolve(__dirname, "stage.html");
  } catch {
    return false;
  }
}

function isVdoOriginUrl(raw) {
  if (typeof raw !== "string") return false;
  try {
    return new URL(raw).origin === VDO_ORIGIN;
  } catch {
    return false;
  }
}

function isDevOriginUrl(raw) {
  if (!DEV_URL || typeof raw !== "string") return false;
  try {
    return new URL(raw).origin === new URL(DEV_URL).origin;
  } catch {
    return false;
  }
}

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
  const url = details.requestingUrl || details.url || details.securityOrigin || "";
  return isAppFileUrl(url) || isDevOriginUrl(url) || isVdoOriginUrl(url);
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
        !isVdoOriginUrl(itemUrl) &&
        !itemUrl.startsWith("blob:") &&
        !itemUrl.startsWith("data:") &&
        !itemUrl.startsWith(`${chatImageStore.SCHEME}://local/`) &&
        !isAppFileUrl(itemUrl)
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
  ses.setDisplayMediaRequestHandler((request, callback) => {
    void screenShare.handle(request, callback);
  });
  const rules = createPermissionRules({
    isTrustedUrl: (url) => isTrustedRequest({ url }),
    isVdoUrl: isVdoOriginUrl,
    isMainContents: (contents) =>
      Boolean(mainWindow) &&
      !mainWindow.isDestroyed() &&
      contents === mainWindow.webContents,
    takeCapture: (purpose) => screenShare.takeCapture(purpose),
  });
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(rules.mayUse(webContents, permission, details));
  });
  // Only answers "could this page ask?"; a recording still needs the request.
  const allowed = new Set(["media", "display-capture"]);
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    if (permission === "notifications") {
      const url = (details && details.requestingUrl) || requestingOrigin || "";
      return isTrustedRequest({ requestingUrl: url });
    }
    if (!allowed.has(permission)) return false;
    const url = (details && details.requestingUrl) || requestingOrigin || "";
    return isTrustedRequest({ requestingUrl: url });
  });
}

// ---------------------------------------------------------------------------
// Main window
// ---------------------------------------------------------------------------
let mainWindow = null;
const pickDirectory = createDirectoryPicker({
  dialog,
  parentWindow: () => mainWindow,
});
// Which page may use the owner's click: the hidden VDO guest for a live
// share, Crew's own page for a still.
function isShareFrame(request, purpose) {
  const frame = request.frame;
  if (!frame || !mainWindow || mainWindow.isDestroyed()) return false;
  const main = mainWindow.webContents.mainFrame;
  if (purpose === "still") return frame === main;
  return (
    frame !== main && frame.top === main && isVdoOriginUrl(request.securityOrigin)
  );
}

async function chooseShareSource(sources) {
  // Isolated QA runs have nobody to click a native dialog.
  if (TEST_HOOK_ENABLED && process.env.CREW_QA_AUTO_APPROVE_COMMANDS === "1") {
    return sources[0];
  }
  const names = sources.map((s) => String(s.name || "Window").slice(0, 60));
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: "question",
    title: "Share window",
    message: "What do you want to share?",
    buttons: [...names, "Cancel"],
    cancelId: names.length,
    defaultId: names.length,
    noLink: false,
  });
  return sources[response] ?? null;
}

const clickWatch = createClickWatch();
const screenShare = createScreenShare({
  getSources: (opts) => desktopCapturer.getSources(opts),
  chooseSource: chooseShareSource,
  systemPicks: systemPicksSource({
    platform: process.platform,
    env: process.env,
    ozone: app.commandLine.getSwitchValue("ozone-platform"),
  }),
  isAllowedFrame: isShareFrame,
  onResult: (result) => sendToWindow(mainWindow, "screen:share-result", result),
});
let stageWindow = null;
let whisperIntake = null;
let cloudWhisperConfig = null;
let screenWindow = null;
let tray = null;
let mainPinned = false;
let stagePinned = true;
const micShortcut = createMicShortcut({
  globalShortcut,
  isFocused: () =>
    Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
  onToggle: ({ muteOnly }) =>
    sendToWindow(mainWindow, "shortcut:mic-toggle", { muteOnly }),
  onStatus: (error) => sendToWindow(mainWindow, "shortcut:mic-status", error),
  releaseOnFocus: !(
    process.platform === "linux" &&
    process.env.CREW_OZONE !== "x11" &&
    process.env.XDG_SESSION_TYPE === "wayland"
  ),
});

// IPC sender validation: only the main renderer may call app channels;
// stage-page channels are accepted only from the current stage window.
const STAGE_SENDER_CHANNELS = new Set([
  "stage:isPinned",
  "stage:setPinned",
  "stage:close-window",
  "stage:event-forward",
]);
function fromMainWindow(event) {
  return Boolean(
    mainWindow &&
      !mainWindow.isDestroyed() &&
      event &&
      event.sender === mainWindow.webContents &&
      (!event.senderFrame ||
        event.senderFrame === mainWindow.webContents.mainFrame),
  );
}
function fromStageWindow(event) {
  return Boolean(
    stageWindow &&
      !stageWindow.isDestroyed() &&
      event &&
      event.sender === stageWindow.webContents &&
      (!event.senderFrame ||
        event.senderFrame === stageWindow.webContents.mainFrame),
  );
}
function isTrustedIpcSender(channel, event) {
  return STAGE_SENDER_CHANNELS.has(channel)
    ? fromStageWindow(event)
    : fromMainWindow(event);
}
// Commands explicitly approved by the owner in this app session (native
// confirm dialog on first use of each distinct command/argv). Build
// commands always pass full: true so the entire command text is shown.
const commandApprover = commandApproval.createCommandApprover({
  ask: (detail, options) => {
    const opts = options || {};
    const choice = dialog.showMessageBoxSync(mainWindow || undefined, {
      type: "warning",
      buttons: ["Cancel", "Run"],
      defaultId: 0,
      cancelId: 0,
      title: opts.title || "Approve local command",
      message: opts.message || "Allow CrewCrows to run this local command?",
      detail,
    });
    return choice === 1;
  },
  // Isolated UI QA only (never normal launches/live app): the QA harness
  // cannot click native OS dialogs. Requires both --test-hook and the
  // explicit QA env flag.
  autoApprove: () =>
    (process.env.CREW_TEST_HOOK === "1" ||
      process.argv.includes("--test-hook")) &&
    process.env.CREW_QA_AUTO_APPROVE_COMMANDS === "1",
});
function confirmLocalCommandOnce(key, detail, options = {}) {
  const text = options.full
    ? String(detail || "")
    : String(detail || "").slice(0, 500);
  return commandApprover.approve(key, text, options);
}
// Main-process proof gate for project:land: proof tokens are issued only
// after a passing verify runs in a scratch worktree for that exact head.
const landingGate = landingGateModule.createLandingGate();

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

const MAIN_WINDOW_MIN_WIDTH = 1020;
// Opt-in test hook (QA / scripted chat injection only): exposes the
// renderer's real sendChat path via window.__crewTest. Off by default in
// normal launches and packaged release builds.
const TEST_HOOK_ENABLED =
  process.env.CREW_TEST_HOOK === "1" || process.argv.includes("--test-hook");

function createMainWindow(pinned) {
  mainPinned = pinned;
  const win = new BrowserWindow({
    title: "CrewCrows",
    // Enforce the chat-minimum layout rule at launch too (sidebar 280 +
    // locked stage 380 + chat minimum 300 = 960 content px).
    width: Math.max(cli.width || 1180, MAIN_WINDOW_MIN_WIDTH),
    height: cli.height || 760,
    ...(cli.x !== null ? { x: cli.x } : {}),
    ...(cli.y !== null ? { y: cli.y } : {}),
    minWidth: MAIN_WINDOW_MIN_WIDTH,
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
      ...(TEST_HOOK_ENABLED
        ? { additionalArguments: ["--crew-test-hook"] }
        : {}),
    },
  });
  mainWindow = win;
  win.on("focus", () => micShortcut.onFocus());
  win.on("blur", () => micShortcut.onBlur());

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
    const allowed = isAppFileUrl(url) || isDevOriginUrl(url);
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
    claudeCode?.cancelAll();
  });
  // A reload or a dead renderer leaves nobody to take the answer.
  win.webContents.on("input-event", (_event, input) => clickWatch.seen(input));
  win.webContents.on("did-navigate", () => claudeCode?.cancelAll());
  win.webContents.on("render-process-gone", () => claudeCode?.cancelAll());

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
    title: title ? `CrewCrows · ${title}` : "CrewCrows stage",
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
  const blockStageNavigation = (event, url) => {
    if (!isStagePageUrl(url)) event.preventDefault();
  };
  win.webContents.on("will-navigate", blockStageNavigation);
  win.webContents.on("will-redirect", blockStageNavigation);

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
  const blockScreenNavigation = (event, targetUrl) => {
    if (!isVdoOriginUrl(targetUrl)) event.preventDefault();
  };
  win.webContents.on("will-navigate", blockScreenNavigation);
  win.webContents.on("will-redirect", blockScreenNavigation);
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
// Set in registerIpc; the window and quit handlers end its programs.
let claudeCode = null;

function registerIpc() {
  // ipcMain.handle throws on a duplicate channel registration.
  if (ipcRegistered) return;
  ipcRegistered = true;
  const ipcHandle = (channel, listener) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (!isTrustedIpcSender(channel, event)) {
        throw new Error("Unauthorized IPC sender");
      }
      return listener(event, ...args);
    });
  const ipcOn = (channel, listener) =>
    ipcMain.on(channel, (event, ...args) => {
      if (!isTrustedIpcSender(channel, event)) return;
      listener(event, ...args);
    });
  const repoGuard = createRepoGuard({ approver: commandApprover });
  // For every channel that can change a repo's files, HEAD or binding: it is
  // refused while a command runs there, and approvals are dropped afterwards.
  // Arguments start with crewId, channelId. repoApprovals.check.cjs fails
  // when a project:* channel is neither registered here nor read-only.
  const ipcRepoChange = (channel, listener) =>
    ipcHandle(
      channel,
      repoGuard.changesRepo(
        (_event, crewIdRaw, channelIdRaw) =>
          resolveBoundProject(crewIdRaw, channelIdRaw).repoPath ?? null,
        listener,
      ),
    );
  ipcHandle("window:focus", () => {
    focusMainWindow();
  });
  // Mute hotkey: the OS grab is held only while the main window is not
  // focused, because it would otherwise swallow the renderer's
  // hold-to-talk keydown/keyup (see micShortcut.cjs).
  ipcHandle("shortcut:set-mic", (_event, args) => micShortcut.set(args));
  // Owner-only LAN whisper intake (external agents -> ElevenLabs speech).
  ipcHandle("whisper:intake:get", () => {
    if (!whisperIntake) {
      return { ok: false, error: "Whisper intake isn't ready yet." };
    }
    return whisperIntake.getConfig();
  });
  ipcHandle("whisper:intake:set", async (_event, args) => {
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
  ipcHandle("whisper:intake:regenerate", () => {
    if (!whisperIntake) {
      return { ok: false, error: "Whisper intake isn't ready yet." };
    }
    return whisperIntake.regenerateToken();
  });
  ipcHandle("whisper:pending", () =>
    whisperIntake ? whisperIntake.getPending() : [],
  );
  ipcHandle("whisper:ack", (_event, id) =>
    whisperIntake ? whisperIntake.ack(typeof id === "string" ? id : "") : false,
  );
  // Per-room Cloudflare Worker whisper settings (URL + per-user token).
  ipcHandle("cloud-whisper:get", (_event, room) => {
    if (!cloudWhisperConfig) {
      return { ok: false, error: "Cloud whisper isn't ready yet." };
    }
    return cloudWhisperConfig.getConfig(typeof room === "string" ? room : "");
  });
  ipcHandle("cloud-whisper:set", (_event, room, opts) => {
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
  ipcHandle("chat-image:save", (_event, dataUrl) =>
    chatImageStore.saveChatImage(app.getPath("userData"), dataUrl),
  );
  ipcHandle("chat-image:prune", (_event, refs) =>
    chatImageStore.pruneChatImages(app.getPath("userData"), refs),
  );
  // A picture linked in chat, on this viewer's click only (pictureLink.cjs).
  const loadPicture = require("./pictureLink.cjs").createPictureLoader();
  ipcHandle("picture-link:load", (_event, url) => loadPicture(url));
  // Image "Download": one native Save dialog from main, then write the
  // validated bytes directly. Avoids anchor-download paths (which opened
  // duplicate save dialogs through will-download) and keeps the dialog
  // bound to our window.
  ipcHandle("image:save-as", async (_event, args) => {
    const prepared = chatImageStore.prepareImageDownload(
      args && typeof args.dataUrl === "string" ? args.dataUrl : "",
      args && typeof args.name === "string" ? args.name : "",
    );
    if (!prepared.ok) return { ok: false, error: prepared.error };
    let result;
    try {
      const owner =
        mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      result = await dialog.showSaveDialog(owner, {
        defaultPath: prepared.filename,
        filters: [
          { name: "Images", extensions: ["jpg", "jpeg", "png", "webp", "gif"] },
          { name: "All Files", extensions: ["*"] },
        ],
      });
    } catch {
      return { ok: false, error: "Couldn't open the save dialog." };
    }
    if (!result || result.canceled || !result.filePath) {
      return { ok: false, canceled: true };
    }
    try {
      await fs.promises.writeFile(result.filePath, prepared.buf);
      return { ok: true };
    } catch {
      return { ok: false, error: "Couldn't save the image." };
    }
  });

  ipcHandle("clipboard:write", (_event, text) => {
    if (typeof text !== "string" || text.length > 65536) return false;
    try {
      clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  });
  ipcHandle("notify", (_event, opts) => {
    try {
      const n = new Notification({
        title: String(opts?.title || "CrewCrows"),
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
      fs.writeFileSync(tmp, JSON.stringify(binds), { mode: 0o600 });
      fs.renameSync(tmp, bindsPath());
    } catch {
      // Persistence is best-effort (same posture as window.json).
    }
  };
  const validKeyPart = (value) =>
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    value !== "__proto__" &&
    value !== "constructor" &&
    value !== "prototype"
      ? value
      : null;
  const validCrewId = validKeyPart;
  const validChannelId = validKeyPart;
  const validChannelPart = (value) => {
    if (value === undefined || value === null || value === "") {
      return { ok: true, channelId: "" };
    }
    const channelId = validChannelId(value);
    return channelId
      ? { ok: true, channelId }
      : { ok: false, channelId: "" };
  };
  const bindKey = (crewId, channelId) => `${crewId}:${channelId}`;
  // Marks a room as unbound while a legacy crew binding still serves others.
  const UNBOUND = "";
  // Per-room (per-channel) binding with legacy crew-only fallback.
  const boundRepo = (crewId, channelId) => {
    const binds = loadBinds();
    if (channelId) {
      const compound = binds[bindKey(crewId, channelId)];
      if (compound === UNBOUND) return null;
      if (typeof compound === "string" && compound) return compound;
    }
    const legacy = binds[crewId];
    return typeof legacy === "string" && legacy ? legacy : null;
  };
  // Hotload path resolution: legacy crew key first, else first room binding.
  const boundRepoForCrew = (crewId) => {
    const binds = loadBinds();
    const legacy = binds[crewId];
    if (typeof legacy === "string" && legacy) return legacy;
    const prefix = `${crewId}:`;
    for (const [key, value] of Object.entries(binds)) {
      if (
        key.startsWith(prefix) &&
        typeof value === "string" &&
        value
      ) {
        return value;
      }
    }
    return null;
  };
  ipcRepoChange("project:pick", async (_event, crewIdRaw, channelIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return { ok: false, error: "Unknown room for repo binding." };
    }
    const picked = await pickDirectory("Choose this device's clone of the project repo");
    if (!picked) return { ok: true, status: null };
    try {
      const status = await gitRunner.introspect(picked);
      const binds = loadBinds();
      const key = channel.channelId
        ? bindKey(crewId, channel.channelId)
        : crewId;
      binds[key] = picked;
      saveBinds(binds);
      return { ok: true, status };
    } catch (err) {
      return { ok: false, error: err?.message || "Couldn't read that repo." };
    }
  });
  ipcRepoChange(
    "project:clone-repo",
    async (_event, crewIdRaw, channelIdRaw, repoUrlRaw) => {
      const crewId = validCrewId(crewIdRaw);
      if (!crewId) {
        return {
          ok: false,
          code: "invalid-crew",
          error: projectSetup.messageForCode("invalid-crew"),
        };
      }
      const channel = validChannelPart(channelIdRaw);
      if (!channel.ok) {
        return {
          ok: false,
          code: "invalid-channel",
          error: projectSetup.messageForCode("invalid-channel"),
        };
      }
      const repoUrl = projectSetup.validateCloneRepoUrl(repoUrlRaw);
      if (!repoUrl) {
        return {
          ok: false,
          code: "invalid-url",
          error: projectSetup.messageForCode("invalid-url"),
        };
      }
      const picked = await pickDirectory("Choose a folder to clone into");
      if (!picked) {
        return { ok: true, status: null, cancelled: true };
      }
      const parentDir = picked;
      const resolved = await projectSetup.resolveCloneDestination(
        parentDir,
        repoUrl,
      );
      if (!resolved.ok) {
        return {
          ok: false,
          code: resolved.code,
          error: projectSetup.messageForCode(resolved.code),
        };
      }
      const { dest } = resolved;
      const cloned = await projectSetup.runGitClone({
        repoUrl,
        parentDir,
        dest,
      });
      if (!cloned.ok) {
        await projectSetup.safeRemovePartialClone(dest, false);
        console.error(`[project:clone-repo] ${cloned.code}`);
        return {
          ok: false,
          code: cloned.code,
          error: projectSetup.messageForCode(cloned.code),
        };
      }
      let status;
      try {
        status = await gitRunner.introspect(dest);
      } catch (err) {
        await projectSetup.safeRemovePartialClone(dest, false);
        const code = typeof err?.code === "string" && err.code ? err.code : "unknown";
        console.error(`[project:clone-repo] introspect:${code}`);
        return {
          ok: false,
          code: "unknown",
          error: projectSetup.messageForCode("unknown"),
        };
      }
      const binds = loadBinds();
      const key = channel.channelId
        ? bindKey(crewId, channel.channelId)
        : crewId;
      binds[key] = dest;
      saveBinds(binds);
      return { ok: true, status };
    },
  );
  // "New project": the renderer sends a name, never a path (newProject.cjs).
  const newProjects = newProject.createNewProjects({
    userDataDir: () => app.getPath("userData"),
    homeDir: () => os.homedir(),
    pickDirectory: () => pickDirectory("Choose the base folder for new projects"),
    introspect: gitRunner.introspect,
  });
  ipcHandle("new-project:preview", (_event, name) => newProjects.preview(name));
  ipcHandle("new-project:choose-base", () => newProjects.chooseBase());
  ipcRepoChange("project:new", async (_event, crewIdRaw, channelIdRaw, name) => {
    const crewId = validCrewId(crewIdRaw);
    const channelId = validChannelId(channelIdRaw);
    if (!crewId || !channelId) return newProject.failure("invalid-room");
    if (boundRepo(crewId, channelId)) return newProject.failure("already-bound");
    return newProjects.create({
      name,
      link: (folder) => {
        // The room may have got a repo while the project was being made.
        if (boundRepo(crewId, channelId)) return false;
        saveBinds({ ...loadBinds(), [bindKey(crewId, channelId)]: folder });
        return boundRepo(crewId, channelId) === folder;
      },
    });
  });
  ipcHandle("project:status", async (_event, crewIdRaw, channelIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return { ok: false, error: "Unknown room for repo binding." };
    }
    const repoPath = boundRepo(crewId, channel.channelId);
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
      "Uncommitted changes on this device — commit or stash them outside CrewCrows, then retry.",
    detached: "This clone is in detached HEAD — switch to a branch outside CrewCrows, then retry.",
    "no-upstream":
      "This branch has no upstream to sync from — set one up outside CrewCrows, then retry.",
    "in-progress":
      "A merge/rebase is already in progress in this clone — finish or abort it outside CrewCrows, then retry.",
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
      "Switching branches failed — the clone was left unchanged. Untracked files may collide; resolve outside CrewCrows and retry.",
  };
  ipcRepoChange("project:sync", async (_event, crewIdRaw, channelIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo sync." };
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return { ok: false, error: "Unknown room for repo sync." };
    }
    const repoPath = boundRepo(crewId, channel.channelId);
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
  ipcHandle("project:branches", async (_event, crewIdRaw, channelIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return { ok: false, error: "Unknown room for repo binding." };
    }
    const repoPath = boundRepo(crewId, channel.channelId);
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
  ipcRepoChange(
    "project:switch",
    async (_event, crewIdRaw, channelIdRaw, branchRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return { ok: false, error: "Unknown room for repo binding." };
    }
    if (
      typeof branchRaw !== "string" ||
      !branchRaw ||
      branchRaw.length > 128
    ) {
      return { ok: false, error: "Invalid branch." };
    }
    const repoPath = boundRepo(crewId, channel.channelId);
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
  },
  );
  ipcRepoChange("project:unbind", async (_event, crewIdRaw, channelIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return { ok: false, error: "Unknown room for repo binding." };
    }
    const binds = loadBinds();
    const key = channel.channelId
      ? bindKey(crewId, channel.channelId)
      : crewId;
    if (channel.channelId && binds[crewId]) binds[key] = UNBOUND;
    else delete binds[key];
    saveBinds(binds);
    return { ok: true, status: null };
  });
  // Landing write surface (propose → verify → land): all ops resolve
  // the bound clone path main-side; the renderer never supplies a path,
  // URL, or shell command. Failures carry a stable `code` plus fixed
  // user-safe `error` copy (raw git stderr never escapes).
  const resolveBoundProject = (
    crewIdRaw,
    channelIdRaw,
    missingCrewMessage,
  ) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) {
      return {
        ok: false,
        code: "invalid-crew",
        error: missingCrewMessage || "Unknown crew for repo action.",
      };
    }
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return {
        ok: false,
        code: "invalid-channel",
        error: "Unknown room for repo action.",
      };
    }
    const repoPath = boundRepo(crewId, channel.channelId);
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
  ipcHandle(
    "project:remote-branches",
    async (_event, crewIdRaw, channelIdRaw, remoteRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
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
  ipcHandle(
    "project:fetch-ref",
    async (_event, crewIdRaw, channelIdRaw, remoteRaw, branchRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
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
  ipcHandle(
    "project:push-topic",
    async (_event, crewIdRaw, channelIdRaw, remoteRaw, topicRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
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
  ipcHandle(
    "project:diff-stat",
    async (_event, crewIdRaw, channelIdRaw, baseRaw, headRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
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
  ipcHandle(
    "project:commit-range",
    async (_event, crewIdRaw, channelIdRaw, baseRaw, headRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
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
  ipcHandle(
    "project:merge-tree-check",
    async (_event, crewIdRaw, channelIdRaw, topicRaw, trunkRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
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
  // `head` is the full commit sha to verify in a scratch worktree, or "" to
  // run in the working tree (which can never produce a landing proof).
  const approveAndVerify = async ({
    repoPath,
    repoKey,
    argvRaw,
    timeoutMsRaw,
    head,
  }) => {
    const verifyArgv = Array.isArray(argvRaw) ? argvRaw : null;
    const argvKey = JSON.stringify(verifyArgv ?? []);
    const argvText = verifyArgv
      ? commandApproval.formatCommandArgv(verifyArgv)
      : String(argvRaw ?? "");
    let scratch = null;
    // Everything up to the command itself. For a commit this runs under the
    // repo guard, so the packages it copies cannot change after the approval.
    const prepare = async () => {
      if (
        !confirmLocalCommandOnce(
          repoCommandKey(
            "verify",
            repoKey,
            argvKey,
            // A new commit can carry changed scripts: ask per commit.
            head,
          ),
          argvText,
          {
            full: true,
            title: "Approve verify command",
            message: head
              ? `Allow CrewCrows to run this verify command on commit ${head.slice(0, 10)}?`
              : "Allow CrewCrows to run this verify command in the bound repo's working tree?",
          },
        )
      ) {
        return { ok: false, code: "denied", error: "Command was not approved." };
      }
      if (!head) return { ok: true, cwd: repoPath, note: "" };
      scratch = await gitRunner.createScratchWorktree(repoPath, "verify", head);
      const { reason } = await verifyPackages.copyInstalledPackages({
        repoPath,
        scratchPath: scratch.path,
        tracked: await gitRunner.listDependencyFiles(scratch.path),
      });
      return {
        ok: true,
        cwd: scratch.path,
        note: verifyPackages.noteFor(reason),
      };
    };
    try {
      const prepared = head
        ? await repoGuard.runCommand(repoKey, prepare)
        : await prepare();
      if (!prepared.ok) return prepared;
      const { cwd, note } = prepared;
      const result = await gitRunner.runVerify(cwd, argvRaw, timeoutMsRaw);
      const passed =
        result.ok === true &&
        result.exitCode === 0 &&
        result.timedOut !== true;
      const verifyProof =
        passed && scratch
          ? landingGate.recordVerify({
              repoKey,
              head,
              argvKey,
              passed: true,
            })
          : null;
      return {
        ok: true,
        passed,
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        durationMs: result.durationMs,
        output:
          note && !passed ? `${result.output}\n${note}` : result.output,
        truncated: result.truncated,
        ...(verifyProof ? { verifyProof } : {}),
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
          await gitRunner.removeScratchWorktree(repoPath, scratch.path);
        } catch (err) {
          const code = typeof err?.code === "string" ? err.code : "unknown";
          console.error(`[project:run-verify:cleanup] ${code}`);
        }
      }
    }
  };
  ipcHandle(
    "project:run-verify",
    async (_event, crewIdRaw, channelIdRaw, argvRaw, timeoutMsRaw, refRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      const { repoPath } = bound;
      const repoKey = repoKeyFor(repoPath);
      const verify = (head) =>
        approveAndVerify({ repoPath, repoKey, argvRaw, timeoutMsRaw, head });
      if (refRaw === undefined || refRaw === null || refRaw === "") {
        return repoGuard.runCommand(repoKey, () => verify(""));
      }
      // Branch names move: approve, run and prove one resolved commit.
      let head;
      try {
        head = await gitRunner.resolveCommit(repoPath, refRaw);
      } catch (err) {
        return landingFailure(
          "project:run-verify",
          err,
          "Couldn't find the commit to verify.",
        );
      }
      return verify(head);
    },
  );
  ipcHandle(
    "project:land",
    async (
      _event,
      crewIdRaw,
      channelIdRaw,
      remoteRaw,
      topicRaw,
      trunkRaw,
      expectedHeadRaw,
      verifyProofRaw,
    ) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      const expectedHead =
        typeof expectedHeadRaw === "string" ? expectedHeadRaw.trim() : "";
      const repoKey = repoKeyFor(bound.repoPath);
      if (
        !landingGateModule.normalizeHead(expectedHead) ||
        !landingGate.checkLandProof({
          repoKey,
          head: expectedHead,
          proof: typeof verifyProofRaw === "string" ? verifyProofRaw : "",
        })
      ) {
        return {
          ok: false,
          code: "verify-required",
          error: "Run verify for this exact topic head before landing.",
        };
      }
      const dialogField = (value) =>
        String(value || "")
          .replace(/[\r\n]+/g, " ")
          .slice(0, 200);
      const detail = [
        `Remote: ${dialogField(remoteRaw)}`,
        `Topic: ${dialogField(topicRaw)}`,
        `Trunk: ${dialogField(trunkRaw)}`,
        `Head: ${expectedHead.toLowerCase()}`,
        "Verified in a scratch worktree. Fast-forward push only (no force).",
      ].join("\n");
      if (
        !confirmLocalCommandOnce(
          `land:${repoKey}:${String(remoteRaw || "")}:${String(topicRaw || "")}:${String(trunkRaw || "")}:${expectedHead.toLowerCase()}`,
          detail,
          {
            full: true,
            title: "Confirm landing to trunk",
            message: "Land this verified topic onto the remote trunk?",
          },
        )
      ) {
        return {
          ok: false,
          code: "denied",
          error: "Landing was not confirmed.",
        };
      }
      try {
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
  ipcHandle(
    "project:delete-remote-branch",
    async (_event, crewIdRaw, channelIdRaw, remoteRaw, topicRaw, trunkRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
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
  // In-app build-room agent git collaboration: commit, push/pull the
  // current branch, recent log, and create/switch branches. All resolve
  // the bound clone main-side; renderer never supplies a path or argv.
  ipcRepoChange(
    "project:agent-commit",
    async (_event, crewIdRaw, channelIdRaw, messageRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      if (typeof messageRaw !== "string") {
        return landingFailure(
          "project:agent-commit",
          { code: "invalid-commit-message" },
          "Couldn't commit those changes.",
        );
      }
      try {
        const { clean, head, subject, files } = await gitRunner.commitAll(
          bound.repoPath,
          messageRaw,
        );
        return { ok: true, clean, head, subject, files };
      } catch (err) {
        return landingFailure(
          "project:agent-commit",
          err,
          "Couldn't commit those changes.",
        );
      }
    },
  );
  ipcHandle(
    "project:agent-push",
    async (_event, crewIdRaw, channelIdRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      try {
        const { remote, branch, head } = await gitRunner.pushCurrentBranch(
          bound.repoPath,
        );
        return { ok: true, remote, branch, head };
      } catch (err) {
        return landingFailure(
          "project:agent-push",
          err,
          "Couldn't push this branch.",
        );
      }
    },
  );
  ipcRepoChange(
    "project:agent-pull",
    async (_event, crewIdRaw, channelIdRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      try {
        const { outcome, status } = await gitRunner.pullCurrentBranch(
          bound.repoPath,
        );
        return { ok: true, outcome, status };
      } catch (err) {
        return landingFailure(
          "project:agent-pull",
          err,
          "Couldn't pull this branch.",
        );
      }
    },
  );
  ipcHandle(
    "project:agent-log",
    async (_event, crewIdRaw, channelIdRaw, limitRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      try {
        const commits = await gitRunner.recentCommits(
          bound.repoPath,
          limitRaw,
        );
        return { ok: true, commits };
      } catch (err) {
        return landingFailure(
          "project:agent-log",
          err,
          "Couldn't read recent commits.",
        );
      }
    },
  );
  ipcRepoChange(
    "project:agent-branch",
    async (_event, crewIdRaw, channelIdRaw, branchRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      if (
        typeof branchRaw !== "string" ||
        !branchRaw ||
        branchRaw.length > 128
      ) {
        return landingFailure(
          "project:agent-branch",
          { code: "invalid-branch" },
          "Couldn't switch branches.",
        );
      }
      try {
        const { branch, created, status } =
          await gitRunner.createOrSwitchBranch(bound.repoPath, branchRaw);
        return { ok: true, branch, created, status };
      } catch (err) {
        return landingFailure(
          "project:agent-branch",
          err,
          "Couldn't switch branches.",
        );
      }
    },
  );
  // Push one chat image to the bound Build Room repo's shared image branch
  // (electron/imagePush.cjs). Renderer supplies only the bounded image data
  // URL + display name. The checkout stays as it is, but the push runs the
  // owner's pre-push hook, which may change it.
  ipcRepoChange(
    "project:push-chat-image",
    async (_event, crewIdRaw, channelIdRaw, dataUrlRaw, nameRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      const prepared = chatImageStore.prepareImageDownload(
        typeof dataUrlRaw === "string" ? dataUrlRaw : "",
        typeof nameRaw === "string" ? nameRaw : "",
      );
      if (!prepared.ok) {
        return {
          ok: false,
          code: "invalid-image",
          error: "That image couldn't be pushed to the repo.",
        };
      }
      const ext = prepared.ext;
      const base =
        path
          .basename(prepared.filename, `.${ext}`)
          .toLowerCase()
          .replace(/[^a-z0-9._-]+/g, "-")
          .replace(/^[-.]+|[-.]+$/g, "")
          .slice(0, 48) || "image";
      const hash = crypto
        .createHash("sha256")
        .update(prepared.buf)
        .digest("hex")
        .slice(0, 8);
      const fileName = `${base}-${hash}.${ext}`;
      try {
        const pushed = await imagePush.pushChatImage(
          bound.repoPath,
          fileName,
          prepared.buf,
        );
        return { ok: true, ...pushed };
      } catch (err) {
        const code =
          typeof err?.code === "string" && err.code ? err.code : "git-failed";
        console.error(`[project:push-chat-image] ${code}`);
        return { ok: false, code, error: imagePush.messageForCode(code) };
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
      fs.writeFileSync(tmp, JSON.stringify(designated), { mode: 0o600 });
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
  async function resolveHotDir(
    crewId,
    slug,
    dirRaw,
    viaDialog,
    channelIdRaw,
    outputDirRaw,
  ) {
    const crewRepo = boundRepoForCrew(crewId);
    if (typeof dirRaw === "string" && dirRaw) {
      if (!path.isAbsolute(dirRaw)) {
        throw new Error("Pick a build folder first.");
      }
      let real;
      try {
        real = await fs.promises.realpath(dirRaw);
      } catch {
        throw new Error("That build folder couldn't be read. Choose another folder.");
      }
      if (!viaDialog) {
        const roots = [];
        for (const candidate of [os.homedir(), app.getPath("userData"), crewRepo]) {
          if (typeof candidate !== "string" || !candidate) continue;
          try { roots.push(await fs.promises.realpath(candidate)); } catch { /* skip */ }
        }
        const allowed = roots.some(
          (root) => real === root || real.startsWith(root + path.sep),
        );
        if (!allowed) {
          throw new Error(
            "Build folders must live in your home folder, the bound repo, or the app folder. Choose another folder.",
          );
        }
      }
      return real;
    }
    // Build rooms (per-room project): resolve the room's configured
    // static output dir inside THIS device's clone for that room.
    if (
      !viaDialog &&
      typeof channelIdRaw === "string" &&
      channelIdRaw &&
      typeof outputDirRaw === "string" &&
      outputDirRaw
    ) {
      const ch = validChannelPart(channelIdRaw);
      const repoPath =
        ch.ok && ch.channelId ? boundRepo(crewId, ch.channelId) : null;
      if (repoPath) {
        const resolved = buildRoom.resolveOutputDir(repoPath, outputDirRaw);
        if (resolved.ok) return resolved.dir;
      }
    }
    const designatedDir = loadHotDesignated()[crewId]?.[slug];
    if (typeof designatedDir === "string" && designatedDir) {
      if (!path.isAbsolute(designatedDir)) {
        throw new Error("Pick that build folder again.");
      }
      try {
        const real = await fs.promises.realpath(designatedDir);
        return real;
      } catch {
        throw new Error("That designated build folder couldn't be read. Choose another folder.");
      }
    }
    if (typeof crewRepo === "string" && crewRepo) {
      return path.join(crewRepo, "crew-builds", slug);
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
    if (existing?.pending) {
      throw new Error("That build is already starting.");
    }
    if (existing) {
      try { existing.session.stop(); } catch { /* best effort */ }
      hotSessions.delete(key);
    }
    if (hotSessions.size >= MAX_HOT_SESSIONS) {
      throw new Error(
        `Too many hotload sessions on this device (max ${MAX_HOT_SESSIONS}) — stop one first.`,
      );
    }
    const placeholder = { pending: true, session: { stop() {} } };
    hotSessions.set(key, placeholder);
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
    try {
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
    } catch (err) {
      if (hotSessions.get(key) === placeholder) hotSessions.delete(key);
      try { session.stop(); } catch { /* best effort */ }
      throw err;
    }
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
  ipcHandle("hotload:pick", async (_event, crewIdRaw, slugRaw) => {
    const crewId = validCrewId(crewIdRaw);
    const slug = validHotSlug(slugRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for hotload." };
    if (!slug) return { ok: false, error: "Pick a valid topic slug first." };
    const picked = await pickDirectory("Choose the build folder to hotload (needs index.html at its top)");
    if (!picked) return { ok: true, session: null };
    try {
      const dir = await resolveHotDir(crewId, slug, picked, true);
      const entry = await startHotSession(crewId, slug, dir);
      persistHotDesignated(crewId, slug, dir);
      return { ok: true, session: publicHotSession(entry) };
    } catch (err) {
      return hotFailure(err, "Couldn't hotload that folder.");
    }
  });
  ipcHandle(
    "hotload:start",
    async (_event, crewIdRaw, slugRaw, dirRaw, channelIdRaw, outputDirRaw) => {
      const crewId = validCrewId(crewIdRaw);
      const slug = validHotSlug(slugRaw);
      if (!crewId) return { ok: false, error: "Unknown crew for hotload." };
      if (!slug) return { ok: false, error: "Pick a valid topic slug first." };
      if (typeof dirRaw === "string" && dirRaw.length > 4096) {
        return { ok: false, error: "Invalid build folder." };
      }
      try {
        const explicit = typeof dirRaw === "string" && dirRaw ? dirRaw : "";
        const dir = await resolveHotDir(
          crewId,
          slug,
          explicit,
          false,
          channelIdRaw,
          outputDirRaw,
        );
        const entry = await startHotSession(crewId, slug, dir);
        if (explicit) persistHotDesignated(crewId, slug, dir);
        return { ok: true, session: publicHotSession(entry) };
      } catch (err) {
        return hotFailure(err, "Couldn't start the hotload preview.");
      }
    },
  );
  ipcHandle("hotload:stop", async (_event, crewIdRaw, slugRaw) => {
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
  ipcHandle(
    "hotload:hash",
    async (_event, crewIdRaw, slugRaw, dirRaw, channelIdRaw, outputDirRaw) => {
      const crewId = validCrewId(crewIdRaw);
      const slug = validHotSlug(slugRaw);
      if (!crewId) return { ok: false, error: "Unknown crew for hotload." };
      if (!slug) return { ok: false, error: "Pick a valid topic slug first." };
      if (typeof dirRaw === "string" && dirRaw.length > 4096) {
        return { ok: false, error: "Invalid build folder." };
      }
      try {
        const explicit = typeof dirRaw === "string" && dirRaw ? dirRaw : "";
        const dir = await resolveHotDir(
          crewId,
          slug,
          explicit,
          false,
          channelIdRaw,
          outputDirRaw,
        );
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
    },
  );
  ipcHandle("hotload:status", async (_event, crewIdRaw, slugRaw) => {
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
  // Safe build-room repo operations (per-room bound clone): main still
  // validates every path/argv/text; the renderer gates owner opt-in.
  ipcHandle(
    "project:list-files",
    async (_event, crewIdRaw, channelIdRaw, relPathRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      return buildRoom.listFiles(
        bound.repoPath,
        typeof relPathRaw === "string" ? relPathRaw : "",
      );
    },
  );
  ipcHandle(
    "project:read-file",
    async (_event, crewIdRaw, channelIdRaw, relPathRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      return buildRoom.readFile(
        bound.repoPath,
        typeof relPathRaw === "string" ? relPathRaw : "",
      );
    },
  );
  ipcRepoChange(
    "project:write-file",
    async (_event, crewIdRaw, channelIdRaw, relPathRaw, textRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      return buildRoom.writeFile(
        bound.repoPath,
        typeof relPathRaw === "string" ? relPathRaw : "",
        typeof textRaw === "string" ? textRaw : null,
      );
    },
  );
  ipcHandle(
    "project:run-build",
    async (_event, crewIdRaw, channelIdRaw, argvRaw, timeoutMsRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      let timeoutMs = 180000;
      if (
        typeof timeoutMsRaw === "number" &&
        Number.isFinite(timeoutMsRaw) &&
        timeoutMsRaw > 0
      ) {
        timeoutMs = Math.max(
          5000,
          Math.min(600000, Math.floor(timeoutMsRaw)),
        );
      }
      const argvLooksValid =
        Array.isArray(argvRaw) &&
        argvRaw.length > 0 &&
        argvRaw.length <= 16 &&
        argvRaw.every(
          (arg) =>
            typeof arg === "string" &&
            arg.length > 0 &&
            arg.length <= 256 &&
            !/[\0\r\n]/.test(arg),
        );
      const repoKey = repoKeyFor(bound.repoPath);
      return repoGuard.runCommand(repoKey, async () => {
        if (argvLooksValid) {
          const argvKey = JSON.stringify(argvRaw);
          const argvText = commandApproval.formatCommandArgv(argvRaw);
          if (
            !confirmLocalCommandOnce(
              repoCommandKey("build", repoKey, argvKey),
              argvText,
              {
                full: true,
                title: "Approve build command",
                message:
                  "Allow CrewCrows to run this build command in the bound repo?",
              },
            )
          ) {
            return {
              ok: false,
              code: "denied",
              error: "Command was not approved.",
            };
          }
        }
        return buildRoom.runBuild(bound.repoPath, argvRaw, { timeoutMs });
      });
    },
  );
  ipcHandle(
    "project:publish-build",
    async (_event, crewIdRaw, channelIdRaw, slugRaw, outputDirRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return { ok: false, error: bound.error };
      const crewId = validCrewId(crewIdRaw);
      if (!crewId) return { ok: false, error: "Unknown crew for hotload." };
      const slug = validHotSlug(slugRaw);
      if (!slug) return { ok: false, error: "Pick a valid topic slug first." };
      const resolved = buildRoom.resolveOutputDir(
        bound.repoPath,
        typeof outputDirRaw === "string" ? outputDirRaw : "",
      );
      if (!resolved.ok) return { ok: false, error: resolved.error };
      try {
        const entry = await startHotSession(crewId, slug, resolved.dir);
        persistHotDesignated(crewId, slug, resolved.dir);
        return { ok: true, session: publicHotSession(entry) };
      } catch (err) {
        return hotFailure(err, "Couldn't publish that build folder.");
      }
    },
  );
  ipcHandle("update:check", () => requestUpdateCheck());
  ipcHandle("update:download", async () => {
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch {
      // Unsupported self-update target (deb/portable) or feed failure:
      // send the user to the CrewCrows release page instead of failing
      // silently.
      if (UPDATE_RELEASES_URL) {
        await shell.openExternal(UPDATE_RELEASES_URL).catch(() => {});
      }
      return { ok: false };
    }
  });
  ipcHandle("update:openReleases", async () => {
    // Manual fallback to the CrewCrows releases page.
    if (!UPDATE_RELEASES_URL) return;
    await shell.openExternal(UPDATE_RELEASES_URL).catch(() => {});
  });
  ipcHandle("update:quitAndInstall", () => {
    if (!updateDownloadedVersion) return;
    try {
      autoUpdater.quitAndInstall();
    } catch {
      // Update no longer installable; renderer keeps its banner state.
    }
  });
  ipcHandle("window:isPinned", () => mainPinned);
  ipcHandle("screen:arm", (_event, purpose) => {
    if (purpose !== "share" && purpose !== "still") return false;
    if (!clickWatch.isRecent()) return false;
    return screenShare.arm(purpose);
  });
  ipcHandle("screen:disarm", () => screenShare.disarm());
  ipcHandle("window:setPinned", (_event, pinned) => setMainPinned(pinned));

  ipcHandle("stage:isPinned", (event) => {
    if (!fromStageWindow(event)) return false;
    return stagePinned;
  });
  ipcHandle("stage:setPinned", (event, pinned) => {
    if (!fromStageWindow(event)) return stagePinned;
    stagePinned = Boolean(pinned);
    if (stageWindow && !stageWindow.isDestroyed()) {
      applyAlwaysOnTop(stageWindow, stagePinned);
      broadcastPinned(stageWindow, stagePinned, "stage:pinned-changed");
    }
    return stagePinned;
  });

  ipcHandle("stage:open", (event, opts) => {
    if (!fromMainWindow(event)) return false;
    const url = opts && typeof opts.url === "string" ? opts.url : "";
    if (!isAllowedVdoUrl(url, VDO_ORIGIN, MAX_STAGE_URL_LENGTH)) return false;
    try {
      createStageWindow(
        url,
        typeof opts.title === "string" ? opts.title.slice(0, 80) : "",
      );
    } catch {
      return false;
    }
    return true;
  });

  ipcHandle("stage:close", (event) => {
    if (!fromMainWindow(event)) return;
    closeStageWindow();
  });
  ipcHandle("stage:isOpen", (event) => {
    if (!fromMainWindow(event)) return false;
    return Boolean(stageWindow && !stageWindow.isDestroyed());
  });

  // Bigger pop-out window for a screen-share view (view-only VDO URL).
  ipcHandle("screen-window:open", (_event, opts) => {
    const url = opts && typeof opts.url === "string" ? opts.url : "";
    if (!isAllowedVdoUrl(url, VDO_ORIGIN, MAX_SCREEN_URL_LENGTH)) return false;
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
  ipcHandle("screen-window:close", () => {
    closeScreenWindow();
  });

  ipcOn("stage:close-window", (event) => {
    if (!fromStageWindow(event)) return;
    closeStageWindow();
  });

  // Main renderer -> stage page: VDO iframe-API commands.
  ipcOn("stage:command", (event, message) => {
    if (!fromMainWindow(event)) return;
    if (message && typeof message === "object") {
      sendToWindow(stageWindow, "stage:command", message);
    }
  });

  // Stage page -> main renderer: VDO events forwarded from its iframe.
  ipcOn("stage:event-forward", (event, payload) => {
    if (!fromStageWindow(event)) return;
    if (payload && typeof payload === "object") {
      sendToWindow(mainWindow, "stage:event", payload);
    }
  });

  // The "Claude Code" connection. The renderer sends ids, a prompt and a model
  // name; claudeCode.cjs checks them and owns the folder, program and arguments.
  claudeCode = createClaudeCode({
    userDataDir: app.getPath("userData"),
    homeDir: os.homedir(),
    pickDirectory: () => pickDirectory("Choose the folder Claude Code may read"),
  });
  ipcHandle("claude-code:folder", (_event, id) => claudeCode.folder(id));
  ipcHandle("claude-code:pick-folder", (_event, id) => claudeCode.pickFolder(id));
  ipcHandle("claude-code:forget", (_event, id) => claudeCode.forget(id));
  ipcHandle("claude-code:test", (_event, id) => claudeCode.test(id));
  ipcHandle("claude-code:run", (_event, request) => claudeCode.run(request));
  ipcHandle("claude-code:cancel", (_event, jobId) => claudeCode.cancel(jobId));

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
  // Running requests that carry an id, so that the renderer can drop one.
  const NET_FETCH_ID = /^[A-Za-z0-9-]{1,64}$/;
  const netFetches = new Map();
  ipcHandle("net:fetch-cancel", async (_event, requestId) => {
    if (typeof requestId !== "string" || !NET_FETCH_ID.test(requestId)) return;
    netFetches.get(requestId)?.abort();
  });
  ipcHandle("net:fetch", async (_event, args) => {
    const codedError = (code) => {
      const err = new Error(code);
      err.code = code;
      return err;
    };
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      throw codedError("net:bad-args");
    }
    const { url, method, headers, body, timeoutMs, requestId } = args;
    if (
      requestId !== undefined &&
      (typeof requestId !== "string" || !NET_FETCH_ID.test(requestId))
    ) {
      throw codedError("net:bad-args");
    }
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
      const forbidden = new Set([
        "host",
        "cookie",
        "connection",
        "content-length",
        "transfer-encoding",
      ]);
      for (const [key, value] of entries) {
        if (
          key.length > 64 ||
          !NET_FETCH_HEADER_NAME.test(key) ||
          forbidden.has(key.toLowerCase()) ||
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
    if (requestId) netFetches.set(requestId, controller);
    try {
      const { net } = require("electron");
      let currentUrl = parsed;
      let currentMethod = method;
      let currentBody = method === "POST" && typeof body === "string" ? body : undefined;
      let currentHeaders = { ...cleanHeaders };
      let res = null;
      for (let hop = 0; hop <= 3; hop += 1) {
        res = await net.fetch(currentUrl.href, {
          method: currentMethod,
          headers: currentHeaders,
          credentials: "omit",
          redirect: "manual",
          ...(currentBody !== undefined ? { body: currentBody } : {}),
          signal: controller.signal,
        });
        if (res.status < 300 || res.status >= 400) break;
        const location = res.headers.get("location");
        if (!location) break;
        if (hop === 3) throw codedError("net:too-many-redirects");
        let nextUrl;
        try {
          nextUrl = new URL(location, currentUrl);
        } catch {
          throw codedError("net:bad-url");
        }
        if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") {
          throw codedError("net:bad-url");
        }
        if (
          res.status === 303 ||
          ((res.status === 301 || res.status === 302) && currentMethod === "POST")
        ) {
          currentMethod = "GET";
          currentBody = undefined;
        }
        // Never forward credentials to a different origin (and once
        // stripped, do not re-add them if a later hop returns to origin A).
        currentHeaders = netHeaders.headersForRedirect(
          currentHeaders,
          currentUrl,
          nextUrl,
        );
        currentUrl = nextUrl;
      }
      if (!res) throw codedError("net:network");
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
      if (requestId) netFetches.delete(requestId);
    }
  });

  // Local stdio MCP server (explicit Test/call click only): command is
  // tokenized and spawned without a shell in mcpStdio.cjs; child is
  // always cleaned up. Narrow results only — no raw stderr/stdout.
  ipcHandle("mcp:stdio-tools", async (_event, args) => {
    try {
      const command =
        args && typeof args === "object" && typeof args.command === "string"
          ? args.command
          : "";
      if (
        command &&
        !confirmLocalCommandOnce(`mcp:${command}`, command, {
          full: true,
          title: "Approve local MCP command",
          message:
            "Allow CrewCrows to run this local MCP server command?",
        })
      ) {
        return { ok: false, error: "Command was not approved." };
      }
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
  ipcHandle("mcp:stdio-call", async (_event, args) => {
    try {
      const obj = args && typeof args === "object" ? args : {};
      const command = typeof obj.command === "string" ? obj.command : "";
      if (
        command &&
        !confirmLocalCommandOnce(`mcp:${command}`, command, {
          full: true,
          title: "Approve local MCP command",
          message:
            "Allow CrewCrows to run this local MCP server command?",
        })
      ) {
        return { ok: false, error: "Command was not approved." };
      }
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
  const safeStorageUsable = () => {
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      if (
        process.platform === "linux" &&
        typeof safeStorage.getSelectedStorageBackend === "function"
      ) {
        return safeStorage.getSelectedStorageBackend() !== "basic_text";
      }
      return true;
    } catch {
      return false;
    }
  };
  ipcOn("secret:seal", (event, plain) => {
    try {
      if (
        typeof plain !== "string" ||
        plain.length === 0 ||
        plain.length > SECRET_IPC_MAX_PLAIN ||
        !safeStorageUsable()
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
  ipcOn("secret:unseal", (event, sealed) => {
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

  // Read-only AnySkill-compatible GitHub/Gitea skill library (v1).
  // Config/cache live in userData with mode 0600; the repo token is only
  // ever sealed via safeStorage and never returned to the renderer or logged.
  const skillConfigPath = () =>
    path.join(app.getPath("userData"), "skilllibrary.json");
  const skillCachePath = () =>
    path.join(app.getPath("userData"), "skilllibrary-cache.json");
  const SKILL_CONTENT_CACHE_MAX = 50;
  const skillContentCache = new Map();

  const writePrivateJson = (target, payload) => {
    try {
      const dir = path.dirname(target);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${target}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 });
      try {
        fs.chmodSync(tmp, 0o600);
      } catch {
        // Best-effort permissions on filesystems without chmod.
      }
      fs.renameSync(tmp, target);
      try {
        fs.chmodSync(target, 0o600);
      } catch {
        // Best-effort permissions on filesystems without chmod.
      }
      return true;
    } catch {
      return false;
    }
  };

  const loadSkillConfig = () => {
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(skillConfigPath(), "utf8"));
    } catch {
      raw = null;
    }
    const cfg = {
      v: 1,
      enabled: false,
      repo: "",
      branch: "main",
      provider: "github",
      giteaBase: "",
      demo: false,
    };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return cfg;
    cfg.enabled = raw.enabled === true;
    cfg.demo = raw.demo === true;
    const provider = skillLibrary.validateSkillProvider(raw.provider);
    if (provider.ok) cfg.provider = provider.provider;
    if (typeof raw.giteaBase === "string" && raw.giteaBase.trim()) {
      const base = skillLibrary.validateSkillGiteaBase(raw.giteaBase);
      if (base.ok) cfg.giteaBase = base.base;
    }
    if (cfg.provider !== "gitea") cfg.giteaBase = "";
    if (typeof raw.repo === "string" && raw.repo.trim()) {
      const repo = skillLibrary.validateSkillRepo(raw.repo, cfg.provider);
      if (repo.ok) cfg.repo = repo.repo;
    }
    if (typeof raw.branch === "string" && raw.branch.trim()) {
      const branch = skillLibrary.validateSkillBranch(raw.branch);
      if (branch.ok) cfg.branch = branch.branch;
    }
    if (
      typeof raw.tokenSealed === "string" &&
      raw.tokenSealed.length > 0 &&
      raw.tokenSealed.length <= 65536
    ) {
      cfg.tokenSealed = raw.tokenSealed;
    }
    if (cfg.enabled && !cfg.repo && !cfg.demo) cfg.enabled = false;
    return cfg;
  };

  const saveSkillConfig = (cfg) => {
    const provider = cfg.provider === "gitea" ? "gitea" : "github";
    const payload = {
      v: 1,
      enabled: cfg.enabled === true,
      repo: cfg.repo || "",
      branch: cfg.branch || "main",
      provider,
      giteaBase: provider === "gitea" ? cfg.giteaBase || "" : "",
      ...(cfg.demo === true ? { demo: true } : {}),
    };
    if (typeof cfg.tokenSealed === "string" && cfg.tokenSealed) {
      payload.tokenSealed = cfg.tokenSealed;
    }
    return writePrivateJson(skillConfigPath(), payload);
  };

  const loadSkillCache = () => {
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(skillCachePath(), "utf8"));
    } catch {
      raw = null;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (raw.v !== 1) return null;
    const provider = skillLibrary.validateSkillProvider(raw.provider);
    if (!provider.ok) return null;
    let giteaBase = "";
    if (provider.provider === "gitea") {
      const base = skillLibrary.validateSkillGiteaBase(raw.giteaBase);
      if (!base.ok) return null;
      giteaBase = base.base;
    }
    const repo = skillLibrary.validateSkillRepo(raw.repo, provider.provider);
    const branch = skillLibrary.validateSkillBranch(raw.branch);
    if (!repo.ok || !branch.ok) return null;
    if (
      typeof raw.commitSha !== "string" ||
      !/^[0-9a-f]{40}$/.test(raw.commitSha)
    ) {
      return null;
    }
    if (typeof raw.syncedAt !== "number" || !Number.isFinite(raw.syncedAt)) {
      return null;
    }
    const parsed = skillLibrary.parseSkillIndex(
      Array.isArray(raw.skills) ? raw.skills : [],
    );
    if (!parsed.ok) return null;
    return {
      v: 1,
      provider: provider.provider,
      giteaBase,
      repo: repo.repo,
      branch: branch.branch,
      commitSha: raw.commitSha,
      syncedAt: raw.syncedAt,
      skills: parsed.skills,
    };
  };

  const saveSkillCache = (cache) => {
    return writePrivateJson(skillCachePath(), {
      v: 1,
      provider: cache.provider === "gitea" ? "gitea" : "github",
      giteaBase: cache.provider === "gitea" ? cache.giteaBase || "" : "",
      repo: cache.repo,
      branch: cache.branch,
      commitSha: cache.commitSha,
      syncedAt: cache.syncedAt,
      skills: cache.skills,
    });
  };

  const clearSkillCache = () => {
    try {
      fs.rmSync(skillCachePath(), { force: true });
    } catch {
      // Best-effort cache removal.
    }
    skillContentCache.clear();
  };

  const sealSkillToken = (plain) => {
    if (
      typeof plain !== "string" ||
      plain.length === 0 ||
      !safeStorageUsable()
    ) {
      return null;
    }
    try {
      const encrypted = safeStorage.encryptString(plain);
      return Buffer.isBuffer(encrypted) && encrypted.length > 0
        ? encrypted.toString("base64")
        : null;
    } catch {
      return null;
    }
  };

  const unsealSkillToken = (sealed) => {
    if (typeof sealed !== "string" || !sealed || sealed.length > 65536) {
      return null;
    }
    try {
      if (!safeStorage.isEncryptionAvailable()) return null;
      const buf = Buffer.from(sealed, "base64");
      if (buf.length === 0) return null;
      const plain = safeStorage.decryptString(buf);
      return typeof plain === "string" && plain.length > 0 ? plain : null;
    } catch {
      return null;
    }
  };

  const currentSkillCache = (config) => {
    const cache = loadSkillCache();
    const provider = config.provider === "gitea" ? "gitea" : "github";
    const giteaBase = provider === "gitea" ? config.giteaBase || "" : "";
    if (
      !config.repo ||
      !cache ||
      cache.provider !== provider ||
      cache.giteaBase !== giteaBase ||
      cache.repo !== config.repo ||
      cache.branch !== config.branch
    ) {
      return null;
    }
    return cache;
  };

  const skillStatus = () => {
    const config = loadSkillConfig();
    const provider = config.provider === "gitea" ? "gitea" : "github";
    const giteaBase = provider === "gitea" ? config.giteaBase || "" : "";
    if (config.demo) {
      const demoSkills = skillLibrary.demoSkillSummaries();
      return {
        enabled: config.enabled === true,
        demo: true,
        provider,
        giteaBase,
        repo: config.repo || "",
        branch: config.branch || "main",
        hasToken: Boolean(config.tokenSealed),
        commitSha: null,
        syncedAt: null,
        skills: demoSkills,
        cached: demoSkills.length > 0,
      };
    }
    const cache = currentSkillCache(config);
    const matches = Boolean(cache);
    return {
      enabled: config.enabled === true,
      demo: false,
      provider,
      giteaBase,
      repo: config.repo || "",
      branch: config.branch || "main",
      hasToken: Boolean(config.tokenSealed),
      commitSha: matches ? cache.commitSha : null,
      syncedAt: matches ? cache.syncedAt : null,
      skills: matches ? cache.skills : [],
      cached: matches && cache.skills.length > 0,
    };
  };

  ipcHandle("skills:get", () => skillStatus());

  ipcHandle("skills:save", (_event, args) => {
    const input =
      args && typeof args === "object" && !Array.isArray(args) ? args : {};
    const enabled = input.enabled === true;
    const demo = input.demo === true;
    const rawRepo = typeof input.repo === "string" ? input.repo.trim() : "";
    const checkedProvider = skillLibrary.validateSkillProvider(input.provider);
    if (!checkedProvider.ok) {
      return {
        ok: false,
        error: checkedProvider.error,
        status: skillStatus(),
      };
    }
    const provider = checkedProvider.provider;
    const rawGiteaBase =
      typeof input.giteaBase === "string" ? input.giteaBase.trim() : "";
    let giteaBase = "";
    if (provider === "gitea") {
      if (rawGiteaBase) {
        const checkedBase = skillLibrary.validateSkillGiteaBase(rawGiteaBase);
        if (!checkedBase.ok) {
          return {
            ok: false,
            error: checkedBase.error,
            status: skillStatus(),
          };
        }
        giteaBase = checkedBase.base;
      } else if (!demo && (rawRepo || enabled)) {
        const emptyBase = skillLibrary.validateSkillGiteaBase("");
        return {
          ok: false,
          error: emptyBase.error,
          status: skillStatus(),
        };
      }
    }
    if (!rawRepo && enabled && !demo) {
      return {
        ok: false,
        error:
          provider === "gitea"
            ? "Add a Gitea repo like owner/my-skills before enabling the skill library."
            : "Add a GitHub repo like owner/my-skills before enabling the skill library.",
        status: skillStatus(),
      };
    }
    let repo = "";
    if (rawRepo) {
      const checkedRepo = skillLibrary.validateSkillRepo(rawRepo, provider);
      if (!checkedRepo.ok) {
        return {
          ok: false,
          error: checkedRepo.error,
          status: skillStatus(),
        };
      }
      repo = checkedRepo.repo;
    }
    const rawBranch =
      typeof input.branch === "string" ? input.branch.trim() : "";
    const checkedBranch = skillLibrary.validateSkillBranch(
      rawBranch || "main",
    );
    if (!checkedBranch.ok) {
      return {
        ok: false,
        error: checkedBranch.error,
        status: skillStatus(),
      };
    }
    const branch = checkedBranch.branch;
    const existing = loadSkillConfig();
    const existingProvider = existing.provider === "gitea" ? "gitea" : "github";
    const existingBase =
      existingProvider === "gitea" ? existing.giteaBase || "" : "";
    const targetChanged =
      existingProvider !== provider || existingBase !== giteaBase;
    const clearToken = input.clearToken === true;
    let tokenSealed = existing.tokenSealed;
    const rawToken =
      typeof input.token === "string" && input.token.length > 0
        ? input.token
        : "";
    if (clearToken || targetChanged) tokenSealed = undefined;
    if (rawToken) {
      const checkedToken = skillLibrary.validateSkillToken(rawToken, provider);
      if (!checkedToken.ok) {
        return {
          ok: false,
          error: checkedToken.error,
          status: skillStatus(),
        };
      }
      if (checkedToken.token) {
        if (!safeStorageUsable()) {
          return {
            ok: false,
            error:
              "Secure token storage isn't available on this device — use a public repo or enable the system keyring.",
            status: skillStatus(),
          };
        }
        const sealed = sealSkillToken(checkedToken.token);
        if (!sealed) {
          return {
            ok: false,
            error:
              "Secure token storage isn't available on this device — use a public repo or enable the system keyring.",
            status: skillStatus(),
          };
        }
        tokenSealed = sealed;
      }
    }
    const nextConfig = {
      v: 1,
      enabled,
      repo,
      branch,
      demo,
      provider,
      giteaBase,
    };
    if (tokenSealed) nextConfig.tokenSealed = tokenSealed;
    if (!saveSkillConfig(nextConfig)) {
      return {
        ok: false,
        error:
          "Couldn't save the skill library settings — check the disk and try again.",
        status: skillStatus(),
      };
    }
    if (
      !demo &&
      (existing.repo !== repo ||
        existing.branch !== branch ||
        existing.demo ||
        targetChanged)
    ) {
      clearSkillCache();
    }
    return { ok: true, status: skillStatus() };
  });

  ipcHandle("skills:sync", async () => {
    const config = loadSkillConfig();
    const provider = config.provider === "gitea" ? "gitea" : "github";
    const giteaBase = provider === "gitea" ? config.giteaBase || "" : "";
    const fallbackCode = provider === "gitea" ? "gitea" : "github";
    const fallbackError =
      provider === "gitea"
        ? "Gitea couldn't answer that request — try again."
        : "GitHub couldn't answer that request — try again.";
    if (config.demo) {
      return { ok: true, status: skillStatus() };
    }
    if (!config.repo) {
      return {
        ok: false,
        error:
          provider === "gitea"
            ? "Save a Gitea repo first."
            : "Save a GitHub repo first.",
        status: skillStatus(),
      };
    }
    let token = "";
    if (config.tokenSealed) {
      const plain = unsealSkillToken(config.tokenSealed);
      if (!plain) {
        return {
          ok: false,
          error: "Saved token couldn't be read — remove it and paste it again.",
          status: skillStatus(),
        };
      }
      token = plain;
    }
    let result;
    try {
      result = await skillLibrary.syncSkillLibrary({
        provider,
        giteaBase,
        repo: config.repo,
        branch: config.branch || "main",
        token,
      });
    } catch {
      result = {
        ok: false,
        code: fallbackCode,
        error: fallbackError,
      };
    }
    if (!result || result.ok !== true) {
      const code =
        result && typeof result.code === "string"
          ? result.code
          : fallbackCode;
      console.warn(`[skills:sync] ${code}`);
      return {
        ok: false,
        error:
          result && typeof result.error === "string"
            ? result.error
            : fallbackError,
        code,
        status: skillStatus(),
      };
    }
    const cache = {
      v: 1,
      provider,
      giteaBase,
      repo: config.repo,
      branch: config.branch || "main",
      commitSha: result.commitSha,
      syncedAt: result.syncedAt,
      skills: result.skills,
    };
    if (!saveSkillCache(cache)) {
      return {
        ok: false,
        error:
          "Couldn't save the synced skill library — check the disk and try again.",
        status: skillStatus(),
      };
    }
    skillContentCache.clear();
    return { ok: true, status: skillStatus() };
  });

  ipcHandle("skills:read", async (_event, nameRaw) => {
    if (typeof nameRaw !== "string") {
      return { ok: false, error: "That skill name isn't valid." };
    }
    const name = nameRaw.trim();
    if (!name || name.length > 80) {
      return { ok: false, error: "That skill name isn't valid." };
    }
    const config = loadSkillConfig();
    if (config.demo) {
      const demo = skillLibrary.demoSkillContent(name);
      if (!demo) {
        return {
          ok: false,
          error: "Unknown demo skill — check the name and try again.",
        };
      }
      const summary = skillLibrary
        .demoSkillSummaries()
        .find((item) => item.name.toLowerCase() === name.toLowerCase());
      return {
        ok: true,
        name: summary ? summary.name : name,
        category: summary ? summary.category : "",
        description: summary ? summary.description : "",
        text: demo.text,
        truncated: demo.truncated === true,
        commitSha: "demo",
      };
    }
    const cache = currentSkillCache(config);
    if (!cache) {
      return { ok: false, error: "Sync the skill library first." };
    }
    const lowerName = name.toLowerCase();
    const skill = cache.skills.find(
      (item) => item.name.toLowerCase() === lowerName,
    );
    if (!skill) {
      return {
        ok: false,
        error: "Unknown skill — refresh the skill library and check the name.",
      };
    }
    const provider = config.provider === "gitea" ? "gitea" : "github";
    const giteaBase = provider === "gitea" ? config.giteaBase || "" : "";
    const cacheKey = `${provider}:${giteaBase}:${cache.commitSha}:${skill.name}`;
    const cached = skillContentCache.get(cacheKey);
    if (cached) return { ok: true, ...cached };
    let token = "";
    if (config.tokenSealed) {
      const plain = unsealSkillToken(config.tokenSealed);
      if (!plain) {
        return {
          ok: false,
          error: "Saved token couldn't be read — remove it and paste it again.",
        };
      }
      token = plain;
    }
    const fallbackError =
      provider === "gitea"
        ? "Gitea couldn't answer that request — try again."
        : "GitHub couldn't answer that request — try again.";
    let result;
    try {
      result = await skillLibrary.readSkillContent({
        provider,
        giteaBase,
        repo: config.repo,
        token,
        commitSha: cache.commitSha,
        path: skill.path,
      });
    } catch {
      result = {
        ok: false,
        error: fallbackError,
      };
    }
    if (!result || result.ok !== true) {
      return {
        ok: false,
        error:
          result && typeof result.error === "string"
            ? result.error
            : fallbackError,
      };
    }
    const entry = {
      name: skill.name,
      category: skill.category,
      description: skill.description,
      text: result.text,
      truncated: result.truncated === true,
      commitSha: cache.commitSha,
    };
    if (skillContentCache.size >= SKILL_CONTENT_CACHE_MAX) {
      const oldest = skillContentCache.keys().next().value;
      if (oldest !== undefined) skillContentCache.delete(oldest);
    }
    skillContentCache.set(cacheKey, entry);
    return { ok: true, ...entry };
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
      { label: "Show CrewCrows", click: () => focusMainWindow() },
      {
        label: "Pin on top",
        type: "checkbox",
        checked: mainPinned,
        click: (item) => setMainPinned(item.checked),
      },
      { type: "separator" },
      { label: "Quit CrewCrows", click: () => app.quit() },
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
    tray.setToolTip("CrewCrows");
    tray.on("click", () => focusMainWindow());
    refreshTrayMenu();
  } catch {
    tray = null; // No systray available (e.g. headless) — app still works.
  }
}

// ---------------------------------------------------------------------------
// Auto-updates (GitHub Releases via electron-updater; packaged builds only)
// ---------------------------------------------------------------------------
// Final CrewCrows releases live at SilverServerT/CrewCrows. package.json
// carries the matching `build.publish` feed so electron-builder embeds
// app-update.yml in packaged builds; this URL is the manual fallback for
// targets that cannot self-update (portable/deb) or when a download fails.
const UPDATE_RELEASES_URL =
  "https://github.com/SilverServerT/CrewCrows/releases/latest";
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

function checkForUpdates() {
  void autoUpdater.checkForUpdates().catch(() => {});
}

// Extra check when a peer runs a newer version; only once the updater is set
// up, which needs a packaged build and a feed.
const requestUpdateCheck = createUpdateCheck({
  isEnabled: () => autoUpdatesInstalled,
  downloadedVersion: () => updateDownloadedVersion,
  announceDownloaded: (version) =>
    broadcastUpdate({ type: "downloaded", version }),
  check: checkForUpdates,
});

function setupAutoUpdates() {
  // One set of updater listeners/timers per process: re-registering
  // would duplicate broadcasts and background downloads.
  if (!app.isPackaged || autoUpdatesInstalled) return;
  // Fail safe if no publish feed/URL is configured: skip registering
  // listeners/timers instead of error-broadcasting on a timer.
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
  autoUpdateTimer = setTimeout(checkForUpdates, 8000);
  autoUpdateTimer.unref?.();
  autoUpdateInterval = setInterval(checkForUpdates, 60 * 60 * 1000);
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
    protocol.handle(
      chatImageStore.SCHEME,
      chatImageStore.protocolHandler(app.getPath("userData")),
    );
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
    claudeCode?.killAllNow();
    try {
      globalShortcut.unregisterAll();
    } catch {
      // Best effort.
    }
    stopAutoUpdates();
    if (whisperIntake) void whisperIntake.stop().catch(() => {});
    if (tray && !tray.isDestroyed()) tray.destroy();
    tray = null;
  });
}
