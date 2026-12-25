// Runs the picture, clipboard and notification handlers with a stand-in for
// Electron: no real dialog, clipboard or notification is used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { describe, it, beforeEach, after } = require("node:test");

const base = fs.mkdtempSync(path.join(os.tmpdir(), "crew-media-"));
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(24),
]);
const PNG_URL = `data:image/png;base64,${PNG.toString("base64")}`;

const handlers = new Map();
let dialogs = [];
let copied = [];
let shown = [];
let focused = 0;
let saveAnswer = async () => ({ canceled: true });
let copy = (text) => copied.push(text);
let window = null;

class FakeNotification {
  constructor(options) {
    this.options = options;
  }
  on(name, fn) {
    this[name] = fn;
  }
  show() {
    shown.push(this);
  }
}

const load = Module._load;
Module._load = function (name, ...rest) {
  if (name !== "electron") return load.call(this, name, ...rest);
  return {
    app: { getPath: () => base },
    clipboard: { writeText: (text) => copy(text) },
    dialog: {
      showSaveDialog: (owner, options) => {
        dialogs.push({ owner, options });
        return saveAnswer();
      },
    },
    Notification: FakeNotification,
  };
};
try {
  require("./media.cjs").registerMediaIpc({
    ipcHandle: (name, fn) => handlers.set(name, fn),
    getMainWindow: () => window,
    focusMainWindow: () => {
      focused += 1;
    },
  });
} finally {
  Module._load = load;
}

const call = (channel, ...args) => handlers.get(channel)({}, ...args);

beforeEach(() => {
  dialogs = [];
  copied = [];
  shown = [];
  focused = 0;
  window = null;
  saveAnswer = async () => ({ canceled: true });
  copy = (text) => copied.push(text);
});
after(() => fs.rmSync(base, { recursive: true, force: true }));

it("registers every channel through ipcHandle", () => {
  assert.deepEqual([...handlers.keys()].sort(), [
    "chat-image:prune",
    "chat-image:save",
    "clipboard:write",
    "image:save-as",
    "notify",
    "picture-link:load",
  ]);
});

describe("chat pictures", () => {
  it("keeps a real picture in the profile and nothing else", async () => {
    const files = () =>
      fs.readdirSync(base, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
    for (const bad of [undefined, {}, "../../x", "data:text/html;base64,PGI+", "data:image/png;base64,PGI+"]) {
      await call("chat-image:save", bad);
      assert.equal(files().length, 0, String(bad));
    }
    await call("chat-image:save", PNG_URL);
    assert.equal(files().length, 1);
  });

  it("does not load a picture from an address that is not https", async () => {
    for (const url of [undefined, {}, "file:///etc/hosts", "http://127.0.0.1:1/a.png", "javascript:1"]) {
      const result = await call("picture-link:load", url);
      assert.notEqual(result?.ok, true, String(url));
    }
  });
});

describe("image:save-as", () => {
  it("asks nothing and writes nothing for data that is no picture", async () => {
    for (const args of [undefined, null, {}, { dataUrl: 7 }, { dataUrl: "data:text/html;base64,PGI+" }]) {
      assert.equal((await call("image:save-as", args)).ok, false);
    }
    assert.equal(dialogs.length, 0);
  });

  it("writes only to the place the owner chose", async () => {
    const target = path.join(base, "chosen.png");
    saveAnswer = async () => ({ canceled: false, filePath: target });
    window = { isDestroyed: () => false };
    const result = await call("image:save-as", {
      dataUrl: PNG_URL,
      name: "../../evil/cat.exe",
      filePath: path.join(base, "other.png"),
    });
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(fs.readFileSync(target), PNG);
    assert.equal(fs.existsSync(path.join(base, "other.png")), false);
    const { owner, options } = dialogs[0];
    assert.equal(owner, window);
    assert.equal(path.basename(options.defaultPath), options.defaultPath);
    assert.match(options.defaultPath, /\.png$/);
  });

  it("writes nothing when the owner cancels", async () => {
    const target = path.join(base, "cancelled.png");
    saveAnswer = async () => ({ canceled: true, filePath: target });
    assert.deepEqual(await call("image:save-as", { dataUrl: PNG_URL }), { ok: false, canceled: true });
    assert.equal(fs.existsSync(target), false);
  });

  it("does not leak the cause of a failure", async () => {
    saveAnswer = async () => {
      throw new Error("private detail");
    };
    window = { isDestroyed: () => true };
    assert.deepEqual(await call("image:save-as", { dataUrl: PNG_URL }), {
      ok: false,
      error: "Couldn't open the save dialog.",
    });
    assert.equal(dialogs[0].owner, undefined);
    saveAnswer = async () => ({ filePath: path.join(base, "missing", "a.png") });
    assert.deepEqual(await call("image:save-as", { dataUrl: PNG_URL }), {
      ok: false,
      error: "Couldn't save the image.",
    });
  });
});

describe("clipboard:write", () => {
  it("copies text up to 64 K characters and nothing else", async () => {
    const most = "a".repeat(65536);
    assert.equal(await call("clipboard:write", most), true);
    for (const bad of [`${most}a`, 7, null, undefined, {}, ["a"]]) {
      assert.equal(await call("clipboard:write", bad), false);
    }
    assert.deepEqual(copied, [most]);
  });

  it("reports a clipboard that does not work", async () => {
    copy = () => {
      throw new Error("no clipboard");
    };
    assert.equal(await call("clipboard:write", "a"), false);
  });
});

describe("notify", () => {
  it("shows text only, and a click brings Crew to the front", async () => {
    await call("notify", { title: 7, body: { toString: () => "b" }, icon: "/etc/hosts", silent: true });
    await call("notify", undefined);
    assert.deepEqual(
      shown.map((n) => n.options),
      [
        { title: "7", body: "b" },
        { title: "CrewCrows", body: undefined },
      ],
    );
    shown[0].click();
    assert.equal(focused, 1);
  });

  it("survives text that cannot be read", async () => {
    await call("notify", { title: { toString: () => { throw new Error("x"); } } });
    assert.equal(shown.length, 0);
  });
});
