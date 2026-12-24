// Hidden Electron guest used by scripts/fake-guest.mjs.
// Loads a VDO.Ninja room push URL from FAKE_GUEST_URL (never logged) and
// optionally overrides getUserMedia via FAKE_GUEST_PRELOAD (Steve sample).
const { app, BrowserWindow } = require("electron");
const DEFAULT_MAX_MS = 60 * 60 * 1000;
const maxMs = Number(process.env.FAKE_GUEST_MAX_MS);
// Backstop: a guest must leave the room even if its launcher is gone.
setTimeout(() => app.exit(0), Math.min(maxMs > 0 ? maxMs : DEFAULT_MAX_MS, 2 ** 31 - 1));
app.commandLine.appendSwitch("ozone-platform", "x11");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.whenReady().then(() => {
  const preload = process.env.FAKE_GUEST_PRELOAD || "";
  const win = new BrowserWindow({
    width: 320,
    height: 180,
    show: false,
    title: "CrewCrows Fake Guest",
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: preload ? false : true,
      nodeIntegration: false,
      ...(preload ? { preload } : {}),
    },
  });
  win.webContents.session.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(["media", "display-capture", "notifications"].includes(permission));
  });
  win.webContents.session.setPermissionCheckHandler((_wc, permission) => {
    return ["media", "display-capture", "notifications"].includes(permission);
  });
  void win.loadURL(process.env.FAKE_GUEST_URL || "about:blank");
});
app.on("window-all-closed", () => app.quit());
