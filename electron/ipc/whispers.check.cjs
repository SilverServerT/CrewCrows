// Runs the whisper handlers with stand-ins for both services. What the
// services do is checked in whisperIntake and cloudWhisperConfig.
const assert = require("node:assert/strict");
const { describe, it, beforeEach } = require("node:test");
const { registerWhispersIpc } = require("./whispers.cjs");

const handlers = new Map();
let calls = [];
let intake = null;
let cloud = null;

const service = (names) =>
  Object.fromEntries(
    names.map((name) => [
      name,
      (...args) => {
        calls.push([name, ...args]);
        return `${name} result`;
      },
    ]),
  );

registerWhispersIpc({
  ipcHandle: (name, fn) => handlers.set(name, fn),
  getWhisperIntake: () => intake,
  getCloudWhisperConfig: () => cloud,
});
const call = async (channel, ...args) => handlers.get(channel)({}, ...args);

beforeEach(() => {
  calls = [];
  intake = service(["getConfig", "setConfig", "regenerateToken", "getPending", "ack"]);
  cloud = service(["getConfig", "setConfig"]);
});

it("registers every channel through ipcHandle", () => {
  assert.deepEqual([...handlers.keys()].sort(), [
    "cloud-whisper:get",
    "cloud-whisper:set",
    "whisper:ack",
    "whisper:intake:get",
    "whisper:intake:regenerate",
    "whisper:intake:set",
    "whisper:pending",
  ]);
});

it("answers safely before the services exist", async () => {
  intake = null;
  cloud = null;
  for (const channel of [
    "whisper:intake:get",
    "whisper:intake:set",
    "whisper:intake:regenerate",
    "cloud-whisper:get",
    "cloud-whisper:set",
  ]) {
    const result = await call(channel, {}, {});
    assert.equal(result.ok, false, channel);
    assert.match(result.error, /isn't ready yet/);
  }
  assert.deepEqual(await call("whisper:pending"), []);
  assert.equal(await call("whisper:ack", "a"), false);
});

describe("the intake on this network", () => {
  it("opens only on a real true, and passes on nothing extra", async () => {
    for (const enabled of ["true", 1, {}, undefined, false]) {
      await call("whisper:intake:set", { enabled, port: 8900 });
    }
    await call("whisper:intake:set", { enabled: true, port: 8901, token: "made-up", host: "x" });
    assert.deepEqual(calls, [
      ...Array(5).fill(["setConfig", { enabled: false, port: 8900 }]),
      ["setConfig", { enabled: true, port: 8901 }],
    ]);
  });

  it("refuses settings that are not an object", async () => {
    for (const args of [undefined, null, true, "x", []]) {
      assert.deepEqual(await call("whisper:intake:set", args), {
        ok: false,
        error: "Invalid whisper settings.",
      });
    }
    assert.deepEqual(calls, []);
  });

  it("passes on only text as a whisper id", async () => {
    await call("whisper:ack", "id-1");
    await call("whisper:ack", { id: "id-1" });
    assert.deepEqual(calls, [["ack", "id-1"], ["ack", ""]]);
  });
});

describe("the cloud connection of a room", () => {
  it("passes on only text as the room", async () => {
    await call("cloud-whisper:get", "room");
    await call("cloud-whisper:get", { room: "room" });
    assert.deepEqual(calls, [["getConfig", "room"], ["getConfig", ""]]);
  });

  it("refuses broken settings", async () => {
    for (const args of [[], [7, {}], ["room"], ["room", null], ["room", "x"]]) {
      assert.deepEqual(await call("cloud-whisper:set", ...args), {
        ok: false,
        error: "Invalid cloud whisper settings.",
      });
    }
    assert.deepEqual(calls, []);
  });

  it("turns on only on a real true, with text or nothing", async () => {
    await call("cloud-whisper:set", "room", { enabled: "yes", url: 7, token: {}, extra: 1 });
    await call("cloud-whisper:set", "room", { enabled: true, url: "https://a.b", token: "made-up" });
    assert.deepEqual(calls, [
      ["setConfig", "room", { enabled: false, url: "", token: "" }],
      ["setConfig", "room", { enabled: true, url: "https://a.b", token: "made-up" }],
    ]);
  });
});
