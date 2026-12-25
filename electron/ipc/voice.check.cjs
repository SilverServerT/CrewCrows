const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { afterEach, beforeEach, test } = require("node:test");
const assert = require("node:assert/strict");
const { registerVoiceIpc } = require("./voice.cjs");

let root;
let handlers;
let started;
let api;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "voice-ipc-"));
  handlers = new Map();
  started = [];
  api = registerVoiceIpc({
    ipcHandle: (name, fn) => handlers.set(name, (...args) => fn({}, ...args)),
    userDataDir: () => root,
    fetchFn: async () => new Response("model"),
    files: [
      {
        name: "model.bin",
        url: "https://files.example/model.bin",
        bytes: 5,
        sha256: crypto.createHash("sha256").update("model").digest("hex"),
      },
    ],
    startWorker: (dir) => {
      const child = new EventEmitter();
      child.kill = () => {};
      child.postMessage = ({ id, text }) =>
        setImmediate(() => child.emit("message", { id, audioBase64: `${dir}|${text}` }));
      started.push(child);
      return child;
    },
  });
});
afterEach(() => {
  api.stop();
  fs.rmSync(root, { recursive: true, force: true });
});
const call = (name, ...args) => handlers.get(name)(...args);

test("speaks only after the download, and not after removing it", async () => {
  const request = { text: " hi ", voice: "easton" };
  assert.match((await call("voice:speak", request)).error, /Download the free voice first/);
  assert.equal(started.length, 0);
  assert.deepEqual(await call("voice:download"), { ok: true });
  assert.equal((await call("voice:status")).installed, true);
  assert.deepEqual(await call("voice:speak", request), {
    ok: true,
    audioBase64: `${path.join(root, "free-voice")}|hi`,
  });
  assert.deepEqual(await call("voice:remove"), { ok: true });
  assert.equal((await call("voice:speak", request)).ok, false);
});

test("refuses unknown voices, paths and overlong or missing text", async () => {
  await call("voice:download");
  for (const args of [
    undefined,
    { text: "", voice: "easton" },
    { text: "x".repeat(1001), voice: "easton" },
    { text: "hi", voice: "../../secret" },
    { text: "hi", voice: "constructor" },
    { text: "hi" },
    { text: { a: 1 }, voice: "easton" },
  ]) {
    assert.equal((await call("voice:speak", args)).ok, false);
  }
  assert.equal(started.length, 0);
});
