// node --test electron/trust.check.cjs
// The rules in trust.cjs, and that main.cjs asks them everywhere.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { describe, it } = require("node:test");
const {
  createTrust,
  devUrlFor,
  mayOpenOutside,
  STAGE_SENDER_CHANNELS,
} = require("./trust.cjs");

const VDO = "https://vdo.ninja";
const DEV = "http://localhost:5173";
const distDir = path.resolve(__dirname, "..", "dist");
const stagePage = path.join(__dirname, "stage.html");
const fileUrl = (...parts) => pathToFileURL(path.join(...parts)).href;
const APP = fileUrl(distDir, "index.html");
const STAGE = fileUrl(stagePage);

function fakeWindow() {
  const mainFrame = { name: "main" };
  mainFrame.top = mainFrame;
  let destroyed = false;
  return {
    webContents: { mainFrame },
    isDestroyed: () => destroyed,
    destroy: () => {
      destroyed = true;
    },
  };
}

function rig({ devUrl = "" } = {}) {
  const windows = { main: fakeWindow(), stage: fakeWindow() };
  const trust = createTrust({
    distDir,
    stagePage,
    devUrl,
    vdoOrigin: VDO,
    imageScheme: "crew-image",
    mainWindow: () => windows.main,
    stageWindow: () => windows.stage,
  });
  return { trust, windows };
}

// Addresses that look right but are not, and broken input.
const LOOKALIKES = [
  "https://vdo.ninja.example.com/",
  "https://vdo.ninja@example.com/",
  "https://example.com/?u=https://vdo.ninja",
  "https://sub.vdo.ninja/",
  "https://vdo.ninja:8443/",
  "http://vdo.ninja/",
  "javascript:alert(1)",
  "about:blank",
  "data:text/html,x",
  fileUrl(`${distDir}-evil`, "index.html"),
  fileUrl(distDir, "..", "package.json"),
  `${pathToFileURL(distDir).href}/../electron/main.cjs`,
  `${pathToFileURL(distDir).href}/%2e%2e/package.json`,
  "file://%zz",
  "",
  null,
  undefined,
  42,
  {},
];

describe("pages", () => {
  it("lets each window go to its own page only", () => {
    const { trust } = rig();
    const rules = {
      mayMainNavigate: APP,
      mayStageNavigate: STAGE,
      mayScreenNavigate: `${VDO}/?view=a`,
    };
    for (const [rule, own] of Object.entries(rules)) {
      for (const url of [APP, STAGE, `${VDO}/?view=a`, DEV]) {
        assert.equal(trust[rule](url), url === own, `${rule} ${url}`);
      }
      for (const url of LOOKALIKES) assert.equal(trust[rule](url), false, `${rule} ${url}`);
    }
    assert.equal(trust.mayStageNavigate(`${STAGE}?url=x`), true);
  });

  it("trusts the dev server only when one is set", () => {
    assert.equal(rig().trust.mayMainNavigate(`${DEV}/`), false);
    const { trust } = rig({ devUrl: DEV });
    assert.equal(trust.mayMainNavigate(`${DEV}/x`), true);
    assert.equal(trust.isOwnPage(`${DEV}/x`), true);
    assert.equal(trust.mayMainNavigate("http://localhost:5174/"), false);
    assert.equal(rig({ devUrl: "not a url" }).trust.mayMainNavigate("not a url"), false);
  });

  it("reads a dev server address only in a development run", () => {
    const env = { CREW_DEV_URL: DEV };
    assert.equal(devUrlFor({ isPackaged: false, env }), DEV);
    assert.equal(devUrlFor({ isPackaged: true, env }), "");
    assert.equal(devUrlFor({ isPackaged: false, env: {} }), "");
  });

  it("takes only a web address as the dev server", () => {
    // Without a web scheme the origin is "null", which matches other pages.
    for (const devUrl of ["localhost:5173", "data:text/html,x", "file:///tmp/x.html", "about:blank"]) {
      assert.equal(devUrlFor({ isPackaged: false, env: { CREW_DEV_URL: devUrl } }), "", devUrl);
      const { trust } = rig({ devUrl });
      for (const url of [devUrl, "data:text/html,y", "about:blank"]) {
        assert.equal(trust.mayMainNavigate(url), false, `${devUrl} ${url}`);
      }
    }
  });

  it("keeps a call page and a live build on their own address", () => {
    const { trust } = rig();
    const call = `${VDO}/?room=a`;
    const build = `http://127.0.0.1:4100/hot/${"0a".repeat(16)}/`;
    assert.equal(trust.mayFrameNavigate(call, `${VDO}/?room=b`), true);
    assert.equal(trust.mayFrameNavigate(build, `${build}level2.html?x=1`), true);
    for (const from of [call, build]) {
      for (const to of ["https://example.com/", "http://127.0.0.1:4101/", "http://localhost:4100/", "about:blank", ...LOOKALIKES]) {
        assert.equal(trust.mayFrameNavigate(from, to), false, `${from} ${to}`);
      }
    }
    // The owner's own preview address may send you on, for example to sign in.
    assert.equal(trust.mayFrameNavigate("http://localhost:5174/", "https://example.com/"), true);
    // A frame's first page is Crew's choice.
    for (const from of ["", "about:blank", undefined]) {
      assert.equal(trust.mayFrameNavigate(from, call), true);
    }
  });

  it("opens only web and mail links outside the app", () => {
    for (const url of ["https://a.b", "HTTP://a.b", "mailto:a@b.c"]) {
      assert.equal(mayOpenOutside(url), true, url);
    }
    for (const url of ["file:///etc/passwd", "javascript:x", "crew://join/x", "smb://a/b", " https://a.b", "vscode://x", ""]) {
      assert.equal(mayOpenOutside(url), false, url);
    }
  });
});

describe("permissions", () => {
  it("knows the windows that hold a call", () => {
    const { trust, windows } = rig();
    assert.equal(trust.isCallContents(windows.main.webContents), true);
    assert.equal(trust.isCallContents(windows.stage.webContents), true);
    assert.equal(trust.isCallContents(fakeWindow().webContents), false);
    const { webContents } = windows.stage;
    windows.stage = null;
    assert.equal(trust.isCallContents(webContents), false);
  });

  it("lets only trusted pages ask, and only for what Crew uses", () => {
    const { trust } = rig();
    for (const permission of ["media", "display-capture", "notifications"]) {
      for (const url of [APP, `${VDO}/`]) {
        assert.equal(trust.mayCheckPermission(permission, url, {}), true);
        assert.equal(trust.mayCheckPermission(permission, "", { requestingUrl: url }), true);
      }
      for (const url of LOOKALIKES) {
        assert.equal(trust.mayCheckPermission(permission, url, undefined), false, String(url));
      }
    }
    for (const permission of ["geolocation", "clipboard-read", "hid", "usb", "openExternal", undefined]) {
      assert.equal(trust.mayCheckPermission(permission, APP, {}), false, String(permission));
    }
  });

  it("goes by the page that asks, before the origin around it", () => {
    const { trust } = rig();
    assert.equal(
      trust.mayCheckPermission("media", APP, { requestingUrl: "https://example.com/" }),
      false,
    );
  });

  it("gives a live share to the VDO guest and a still to Crew's own page", () => {
    const { trust, windows } = rig();
    const main = windows.main.webContents.mainFrame;
    const guest = { top: main };
    const deeper = { top: { name: "another window" } };
    const ask = (frame, purpose, securityOrigin = VDO) =>
      trust.isShareFrame({ frame, securityOrigin }, purpose);
    assert.equal(ask(guest, "share"), true);
    assert.equal(ask(main, "still", "file://"), true);
    assert.equal(ask(main, "share"), false);
    assert.equal(ask(guest, "still"), false);
    assert.equal(ask(guest, "share", "https://example.com"), false);
    assert.equal(ask(deeper, "share"), false);
    assert.equal(ask(null, "share"), false);
    windows.main.destroy();
    assert.equal(ask(guest, "share"), false);
    assert.equal(ask(main, "still"), false);
  });
});

describe("senders", () => {
  const sentBy = (win, senderFrame = win.webContents.mainFrame) => ({
    sender: win.webContents,
    senderFrame,
  });

  it("takes the pop-out's own channels from the pop-out, all others from the main page", () => {
    const { trust, windows } = rig();
    for (const channel of [...STAGE_SENDER_CHANNELS, "project:sync", "stage:open", "made:up"]) {
      const forStage = STAGE_SENDER_CHANNELS.has(channel);
      assert.equal(trust.isTrustedIpcSender(channel, sentBy(windows.stage)), forStage, channel);
      assert.equal(trust.isTrustedIpcSender(channel, sentBy(windows.main)), !forStage, channel);
    }
  });

  it("refuses frames inside a page, other windows, closed windows and nothing", () => {
    const { trust, windows } = rig();
    const frame = { top: windows.main.webContents.mainFrame };
    assert.equal(trust.fromMainWindow(sentBy(windows.main, frame)), false);
    assert.equal(trust.fromMainWindow(sentBy(fakeWindow())), false);
    assert.equal(trust.fromMainWindow(undefined), false);
    // Electron gives null once the sending page is gone.
    for (const senderFrame of [null, undefined]) {
      const event = { sender: windows.main.webContents, senderFrame };
      assert.equal(trust.fromMainWindow(event), false, String(senderFrame));
    }
    assert.equal(trust.isMainContents(windows.main.webContents), true);
    assert.equal(trust.isMainContents(windows.stage.webContents), false);
    const old = sentBy(windows.main);
    windows.main.destroy();
    assert.equal(trust.fromMainWindow(old), false);
    assert.equal(trust.isMainContents(old.sender), false);
    windows.main = null;
    assert.equal(trust.fromMainWindow(old), false);
    assert.equal(trust.isMainContents(undefined), false);
  });
});

describe("downloads", () => {
  it("come from Crew, its pictures, VDO.Ninja or the page's own data", () => {
    const { trust } = rig();
    for (const url of [APP, `${VDO}/f`, "blob:x", "data:text/plain,x", "crew-image://local/1"]) {
      assert.equal(trust.mayDownload(url), true, url);
    }
    for (const url of ["https://example.com/a.exe", "crew-image://other/1", "file:///etc/passwd", ""]) {
      assert.equal(trust.mayDownload(url), false, url);
    }
  });
});

describe("main.cjs", () => {
  const flat = (text) => text.replace(/\s+/g, "");
  const main = flat(fs.readFileSync(path.join(__dirname, "main.cjs"), "utf8"));
  const count = (part) => main.split(flat(part)).length - 1;

  it("asks trust.cjs and keeps no rules of its own", () => {
    assert.equal(count("createTrust({"), 1);
    assert.equal(count("new URL("), 0);
    assert.equal(count("file://"), 1, "one comment names the file:// build");
    for (const part of [
      "isAllowedUrl: trust.mayDownload,",
      "isOwnPage: trust.isOwnPage,",
      "isVdoUrl: trust.isVdoOriginUrl,",
      "isMainContents: trust.isMainContents,",
      "isCallContents: trust.isCallContents,",
      "isAllowedFrame: trust.isShareFrame,",
      "trust.mayCheckPermission(permission, requestingOrigin, details)",
      "return trust.isTrustedIpcSender(channel, event);",
    ]) {
      assert.equal(count(part), 1, part);
    }
  });

  it("locks down every window and guards where it goes", () => {
    const windows = count("new BrowserWindow({");
    assert.equal(windows, 3);
    for (const part of ["contextIsolation: true,", "nodeIntegration: false,", "sandbox: true,"]) {
      assert.equal(count(part), windows, part);
    }
    // The function itself, then one call per window.
    assert.equal(count("installExternalLinkHandler(win)"), windows + 1);
    assert.equal(count("if (clicks.use() && mayOpenOutside(url)) {"), 1);
    assert.equal(count("installFrameGuard(win)"), windows + 1);
    // Without these a click or key inside a frame opens nothing.
    assert.equal(count('win.webContents.on("before-mouse-event", (_event, input) => clicks.seen(input));'), 1);
    assert.equal(count('win.webContents.on("before-input-event", (_event, input) => clicks.seen(input));'), 1);
    assert.equal(count('win.webContents.on("will-navigate",'), windows);
    assert.equal(count('win.webContents.on("will-redirect",'), windows);
    // Redirects in frames inside the main page are not its business.
    assert.equal(count("if (event.isMainFrame && !trust.mayMainNavigate(url)) event.preventDefault();"), 1);
    assert.equal(count("process.env.CREW_DEV_URL"), 0);
    assert.equal(count("devUrlFor({ isPackaged: app.isPackaged, env: process.env })"), 1);
    for (const rule of ["mayMainNavigate", "mayStageNavigate", "mayScreenNavigate"]) {
      assert.equal(main.match(new RegExp(`if\\(!trust\\.${rule}\\(\\w+\\)\\)event\\.preventDefault\\(\\)`, "g"))?.length, 1, rule);
    }
  });
});
