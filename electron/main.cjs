const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, protocol, Tray, session, shell } = require("electron");
const { autoUpdater } = require("electron-updater");
const { createUpdateCheck } = require("./updateCheck.cjs");
const { createMicShortcut } = require("./micShortcut.cjs");
const {
  createClickWatch,
  createScreenShare,
  systemPicksSource,
} = require("./screenShare.cjs");
const { createClaudeCode } = require("./claudeCode.cjs");
const { createPermissionRules } = require("./mediaPermissions.cjs");
const { createDirectoryPicker } = require("./directoryPicker.cjs");
const { createWhisperIntake } = require("./whisperIntake.cjs");
const { createCloudWhisperConfig } = require("./cloudWhisperConfig.cjs");
const chatImageStore = require("./chatImageStore.cjs");
const commandApproval = require("./commandApproval.cjs");
const { createProjectBinds } = require("./projectBinds.cjs");
const { crewCodeFromDeepLink } = require("./joinLink.cjs");
const { registerBuildRoomIpc } = require("./ipc/buildRoom.cjs");
const { registerHotloadIpc } = require("./ipc/hotload.cjs");
const { registerLandingIpc } = require("./ipc/landing.cjs");
const { registerMcpIpc } = require("./ipc/mcp.cjs");
const { registerMediaIpc } = require("./ipc/media.cjs");
const { registerNetIpc } = require("./ipc/net.cjs");
const { registerProjectsIpc } = require("./ipc/projects.cjs");
const { registerSecretsIpc } = require("./ipc/secrets.cjs");
const { registerSkillsIpc } = require("./ipc/skills.cjs");
const { registerWhispersIpc } = require("./ipc/whispers.cjs");
const { createRepoGuard } = require("./repoApprovals.cjs");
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
  const projects = createProjectBinds({
    userDataDir: () => app.getPath("userData"),
  });
  // For every channel that can change a repo's files, HEAD or binding: it is
  // refused while a command runs there, and approvals are dropped afterwards.
  // Arguments start with crewId, channelId. repoApprovals.check.cjs fails
  // when a project:* channel is neither registered here nor read-only.
  const ipcRepoChange = (channel, listener) =>
    ipcHandle(
      channel,
      repoGuard.changesRepo(
        (_event, crewIdRaw, channelIdRaw) =>
          projects.resolveBoundProject(crewIdRaw, channelIdRaw).repoPath ?? null,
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

  const shared = { ipcHandle, ipcOn, ipcRepoChange, repoGuard, projects };
  const getMainWindow = () => mainWindow;
  registerWhispersIpc({
    ...shared,
    getWhisperIntake: () => whisperIntake,
    getCloudWhisperConfig: () => cloudWhisperConfig,
  });
  registerMediaIpc({ ...shared, getMainWindow, focusMainWindow });
  registerProjectsIpc({ ...shared, pickDirectory });
  registerLandingIpc({ ...shared, confirmLocalCommandOnce });
  const hotload = registerHotloadIpc({
    ...shared,
    pickDirectory,
    sendToWindow,
    getMainWindow,
  });
  registerBuildRoomIpc({ ...shared, confirmLocalCommandOnce, hotload });
  registerNetIpc(shared);
  registerMcpIpc({ ...shared, confirmLocalCommandOnce });
  registerSecretsIpc(shared);
  registerSkillsIpc(shared);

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
// Parsed strictly in joinLink.cjs.
// Anything unparseable is ignored silently; codes are never logged.
// ---------------------------------------------------------------------------
let pendingJoinCode = null;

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
