// node --test electron/ipc/hotload.check.cjs
// Runs the hotload channels with a stub Electron in a temp folder; the
// previews are real servers on loopback.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { after, afterEach, before, beforeEach, describe, it } = require("node:test");

// native: Windows runners hand out a short temp path (RUNNER~1), the app stores the long one.
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "crew-hot-")));
const userData = path.join(root, "profile");
const home = path.join(root, "home");
const outside = path.join(root, "outside");
const load = Module._load;
const homedir = os.homedir;
const appEvents = new Map();
const mainWindow = { name: "window" };
let handlers;
let sent;
let binds;
let shared;
let projects;

const electron = {
  app: {
    getPath: () => userData,
    on: (name, fn) => appEvents.set(name, fn),
  },
};

function build(dir, marker = "v1") {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), `<h1>${marker}</h1>`);
  return dir;
}
const call = (name, ...args) => handlers.get(name)({}, ...args);
const designatedFile = () => path.join(userData, "hotbuilds.json");
const designated = () => JSON.parse(fs.readFileSync(designatedFile(), "utf8"));
const answers = async (url) => {
  try {
    return (await fetch(url)).status;
  } catch {
    return 0;
  }
};

let registerHotloadIpc;
let createProjectBinds;
before(() => {
  Module._load = function (name, ...rest) {
    return name === "electron" ? electron : load.call(this, name, ...rest);
  };
  os.homedir = () => home;
  ({ registerHotloadIpc } = require("./hotload.cjs"));
  ({ createProjectBinds } = require("../projectBinds.cjs"));
});

beforeEach(() => {
  for (const dir of [userData, home, outside]) fs.mkdirSync(dir, { recursive: true });
  handlers = new Map();
  sent = [];
  binds = path.join(userData, "projectbinds.json");
  projects = createProjectBinds({ userDataDir: () => userData });
  shared = registerHotloadIpc({
    ipcHandle: (name, fn) => {
      assert.equal(handlers.has(name), false);
      handlers.set(name, fn);
    },
    projects,
    sendToWindow: (win, channel, payload) => sent.push({ win, channel, payload }),
    getMainWindow: () => mainWindow,
  });
});

afterEach(() => {
  appEvents.get("before-quit")();
  for (const dir of [userData, home, outside]) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

after(() => {
  Module._load = load;
  os.homedir = homedir;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("hotload:hash of a build that did not change", () => {
  const hotloadServer = require("../hotloadServer.cjs");
  const later = (t, ms) => {
    const real = Date.now;
    t.mock.method(Date, "now", () => real() + ms);
  };
  const hash = async (dir) => (await call("hotload:hash", "crew", "app", dir)).buildId;

  it("reads the files once, and again after any change", async (t) => {
    const scans = t.mock.method(hotloadServer, "scanDir");
    const dir = build(path.join(home, "site"));
    later(t, 10_000);
    const first = await hash(dir);
    assert.equal(await hash(dir), first);
    assert.equal(scans.mock.callCount(), 1);

    // Same size and same modified time, as some copy tools leave it.
    const file = path.join(dir, "index.html");
    const { atime, mtime } = fs.statSync(file);
    await new Promise((resolve) => setTimeout(resolve, 20));
    fs.writeFileSync(file, "<h1>v2</h1>");
    fs.utimesSync(file, atime, mtime);
    const second = await hash(dir);
    assert.notEqual(second, first);
    assert.equal(second, (await hotloadServer.scanDir(dir)).buildId);
  });

  it("does not trust a build that was written a moment ago", async (t) => {
    const scans = t.mock.method(hotloadServer, "scanDir");
    const dir = build(path.join(home, "site"));
    await hash(dir);
    await hash(dir);
    assert.equal(scans.mock.callCount(), 2);
  });

  it("still refuses a folder that became a project root", async (t) => {
    const dir = build(path.join(home, "site"));
    later(t, 10_000);
    assert.ok(await hash(dir));
    fs.mkdirSync(path.join(dir, "node_modules"));
    assert.equal((await call("hotload:hash", "crew", "app", dir)).ok, false);
  });

  it("starting a preview always reads every file", async (t) => {
    const dir = build(path.join(home, "site"));
    later(t, 10_000);
    const id = await hash(dir);
    const read = t.mock.method(fs.promises, "readFile");
    const started = await call("hotload:start", "crew", "app", dir);
    assert.equal(started.session.buildId, id);
    assert.ok(read.mock.calls.some((c) => String(c.arguments[0]).endsWith("index.html")));
  });
});

describe("hotload channels", () => {
  it("registers every channel and shares what publish-build needs", () => {
    assert.deepEqual([...handlers.keys()].sort(), [
      "hotload:hash",
      "hotload:start",
      "hotload:status",
      "hotload:stop",
    ]);
    assert.deepEqual(Object.keys(shared).sort(), [
      "forgetHotDesignated",
      "hotFailure",
      "persistHotDesignated",
      "publicHotSession",
      "startHotSession",
      "validHotSlug",
    ]);
  });

  it("refuses bad crews, slugs and over-long folders", async () => {
    for (const name of ["hotload:start", "hotload:hash"]) {
      assert.equal((await call(name, "__proto__", "app")).error, "Unknown crew for hotload.");
      assert.equal((await call(name, "crew", "../app")).error, "Pick a valid topic slug first.");
    }
    for (const name of ["hotload:start", "hotload:hash"]) {
      assert.deepEqual(await call(name, "crew", "app", `/${"a".repeat(4096)}`), {
        ok: false,
        error: "Invalid build folder.",
      });
    }
    assert.equal((await call("hotload:stop", "crew", "A B")).error, "Unknown hotload session.");
    assert.equal((await call("hotload:status", "", "app")).designated, false);
  });

  it("refuses a folder from the renderer outside home, repo and profile", async () => {
    const dir = build(path.join(outside, "app"));
    fs.symlinkSync(dir, path.join(home, "link"));
    for (const asked of [dir, path.join(home, "link")]) {
      const result = await call("hotload:start", "crew", "app", asked);
      assert.equal(result.ok, false);
      assert.match(result.error, /^Build folders must live in/);
    }
    assert.equal((await call("hotload:start", "crew", "app", "app")).error, "Pick a build folder first.");
    assert.equal(fs.existsSync(designatedFile()), false);
    projects.saveBinds({ crew: outside });
    assert.equal((await call("hotload:hash", "crew", "app", dir)).ok, true);
  });
});

describe("hotload sessions", () => {
  it("serves a named folder and remembers it", async () => {
    const dir = build(path.join(home, "app"));
    const { ok, session } = await call("hotload:start", "crew", "app", dir);
    assert.equal(ok, true);
    assert.match(session.url, /^http:\/\/127\.0\.0\.1:\d+\/hot\/[a-f0-9]{32}\/$/);
    assert.equal(await answers(session.url), 200);
    assert.deepEqual(designated(), { crew: { app: dir } });
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(designatedFile()).mode & 0o777, 0o600);
    }
    const status = await call("hotload:status", "crew", "app");
    assert.deepEqual(status, {
      designated: true,
      active: true,
      name: session.name,
      buildId: session.buildId,
    });
    assert.deepEqual(await call("hotload:stop", "crew", "app"), { ok: true });
    assert.equal(await answers(session.url), 0);
    assert.equal((await call("hotload:status", "crew", "app")).active, false);
  });

  it("looks in the room output, the remembered folder, the repo, then home", async () => {
    const repo = path.join(home, "repo");
    const expected = [
      build(path.join(home, "crew-builds", "app"), "home"),
      build(path.join(repo, "crew-builds", "app"), "repo"),
      build(path.join(home, "picked"), "picked"),
      build(path.join(repo, "dist"), "room"),
    ];
    const ids = [];
    for (const dir of expected) ids.push((await call("hotload:hash", "crew", "app", dir)).buildId);
    assert.equal(new Set(ids).size, 4);
    const found = async () =>
      (await call("hotload:hash", "crew", "app", "", "room", "dist")).buildId;
    assert.equal(await found(), ids[0]);
    projects.saveBinds({ crew: repo, "crew:room": "" });
    assert.equal(await found(), ids[1]);
    shared.persistHotDesignated("crew", "app", expected[2]);
    assert.equal(await found(), ids[2]);
    projects.saveBinds({ "crew:room": repo });
    assert.equal(await found(), ids[3]);
    assert.equal(fs.existsSync(binds), true);
  });

  it("looks further when the remembered folder is gone", async () => {
    build(path.join(home, "crew-builds", "app"));
    shared.persistHotDesignated("crew", "app", path.join(home, "gone"));
    assert.equal((await call("hotload:hash", "crew", "app")).ok, true);
  });

  it("says where to set the folder when there is no build", async () => {
    const { ok, error } = await call("hotload:start", "crew", "app");
    assert.equal(ok, false);
    assert.match(error, /Project tab/);
    assert.match(error, /crew-builds\/app/);
    assert.equal(error.includes(home), false);
  });

  it("runs at most four previews and stops them all on quit", async () => {
    const dir = build(path.join(home, "app"));
    const urls = [];
    for (const slug of ["a", "b", "c", "d"]) {
      urls.push((await call("hotload:start", "crew", slug, dir)).session.url);
    }
    const fifth = await call("hotload:start", "crew", "e", dir);
    assert.match(fifth.error, /^Too many hotload sessions on this device \(max 4\)/);
    // Starting a running one again replaces it.
    const again = await call("hotload:start", "crew", "a", dir);
    assert.equal(again.ok, true);
    assert.equal(await answers(urls[0]), 0);
    appEvents.get("before-quit")();
    for (const url of [...urls, again.session.url]) assert.equal(await answers(url), 0);
  });

  it("refuses a second start while the first is still starting", async () => {
    const dir = build(path.join(home, "app"));
    const first = shared.startHotSession("crew", "app", dir);
    await assert.rejects(
      shared.startHotSession("crew", "app", dir),
      /^Error: That build is already starting\.$/,
    );
    await first;
  });

  it("frees the place of a preview that could not start", async () => {
    const missing = await call("hotload:start", "crew", "app");
    assert.equal(missing.ok, false);
    assert.equal((await call("hotload:status", "crew", "app")).active, false);
  });

  it("tells the window about a changed build, without address or token", async () => {
    const dir = build(path.join(home, "app"));
    const { session } = await call("hotload:start", "crew", "app", dir);
    build(dir, "a longer second version");
    const until = Date.now() + 10_000;
    while (sent.length === 0 && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const { buildId } = await call("hotload:status", "crew", "app");
    assert.notEqual(buildId, session.buildId);
    assert.deepEqual(sent[0], {
      win: mainWindow,
      channel: "hot:changed",
      payload: { crewId: "crew", slug: "app", buildId },
    });
  });
});
