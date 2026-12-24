// Runs the real net:fetch handlers of main.cjs with a stub Electron whose
// requests never answer. No window, network or profile of the app is involved.
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");

const MAIN = path.join(__dirname, "main.cjs");
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "crew-net-"));
const handlers = new Map();
const signals = [];
const load = Module._load;

/** Accepts any property read, call or construction. */
function anything() {
  return new Proxy(function () {}, {
    get: (_t, key) =>
      key === "then" || key === Symbol.toPrimitive ? undefined : anything(),
    apply: () => anything(),
    construct: () => anything(),
  });
}
const withFallback = (known) =>
  new Proxy(known, { get: (t, key) => t[key] ?? anything() });

const electron = withFallback({
  app: withFallback({
    isPackaged: false,
    getPath: () => userData,
    requestSingleInstanceLock: () => true,
    whenReady: () => new Promise(() => {}),
  }),
  ipcMain: { handle: (name, fn) => handlers.set(name, fn), on: () => {} },
  net: {
    fetch: (_url, { signal }) => {
      signals.push(signal);
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")));
      });
    },
  },
});

const invoke = (name, args) => handlers.get(name)({}, args);
const request = (requestId) =>
  invoke("net:fetch", {
    url: "http://127.0.0.1:1/",
    method: "GET",
    timeoutMs: 5000,
    ...(requestId === undefined ? {} : { requestId }),
  });

before(() => {
  Module._load = function (name, ...rest) {
    if (name === "electron") return electron;
    if (name === "electron-updater") return { autoUpdater: anything() };
    return load.call(this, name, ...rest);
  };
  const source = fs.readFileSync(MAIN, "utf8");
  const senderCheck = "function isTrustedIpcSender(channel, event) {";
  const main = new Module(MAIN, module);
  main.filename = MAIN;
  main.paths = module.paths;
  main._compile(
    `${source.replace(senderCheck, `${senderCheck} return true;`)}\nregisterIpc();`,
    MAIN,
  );
});

after(() => {
  Module._load = load;
  fs.rmSync(userData, { recursive: true, force: true });
});

describe("net:fetch cancel", () => {
  it("aborts only the request that was named", async () => {
    signals.length = 0;
    const first = request("agent-one");
    const second = request("agent-two");
    const failed = assert.rejects(first, /net:timeout/);
    await invoke("net:fetch-cancel", "agent-one");
    await failed;
    assert.deepEqual(
      signals.map((s) => s.aborted),
      [true, false],
    );
    await invoke("net:fetch-cancel", "agent-two");
    await assert.rejects(second);
  });

  it("ignores an unknown or malformed id", async () => {
    signals.length = 0;
    const pending = request("agent-three");
    for (const id of ["nope", "", "x".repeat(200), 7, null, { id: "agent-three" }]) {
      await invoke("net:fetch-cancel", id);
    }
    assert.equal(signals[0].aborted, false);
    await invoke("net:fetch-cancel", "agent-three");
    await assert.rejects(pending);
  });

  it("refuses a request with a malformed id", async () => {
    await assert.rejects(request("bad id\n"), /net:bad-args/);
    await assert.rejects(request("x".repeat(65)), /net:bad-args/);
  });
});
