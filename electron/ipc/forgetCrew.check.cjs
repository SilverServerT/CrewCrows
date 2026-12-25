const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { afterEach, beforeEach, test } = require("node:test");
const assert = require("node:assert/strict");
const { registerForgetCrewIpc } = require("./forgetCrew.cjs");

let dir;
let rooms;
let forget;

const file = (name) => path.join(dir, name);
const save = (name, value) => fs.writeFileSync(file(name), JSON.stringify(value));
const load = (name) => JSON.parse(fs.readFileSync(file(name), "utf8"));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "crew-forget-"));
  rooms = [];
  registerForgetCrewIpc({
    ipcHandle: (channel, listener) => {
      assert.equal(channel, "crew:forget");
      forget = (...args) => listener({}, ...args);
    },
    userDataDir: () => dir,
    getCloudWhisperConfig: () => ({
      forgetRoom: (room) => {
        rooms.push(room);
        return true;
      },
    }),
  });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test("deletes this crew's old folder links and whisper key, no others", () => {
  save("projectbinds.json", { crew: "/old", "crew:room": "/room", crew2: "/a", "crew2:room": "/b" });
  save("hotbuilds.json", { crew: { game: "/dist" }, crew2: { game: "/b" } });
  assert.deepEqual(forget("crew", "room-1"), { ok: true });
  assert.deepEqual(load("projectbinds.json"), { crew2: "/a", "crew2:room": "/b" });
  assert.deepEqual(load("hotbuilds.json"), { crew2: { game: "/b" } });
  assert.deepEqual(rooms, ["room-1"]);
  if (process.platform === "win32") return;
  assert.equal(fs.statSync(file("projectbinds.json")).mode & 0o777, 0o600);
});

test("never touches the linked folder", () => {
  const folder = file("project");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "a.txt"), "keep");
  save("projectbinds.json", { crew: folder });
  assert.equal(forget("crew", "room-1").ok, true);
  assert.deepEqual(load("projectbinds.json"), {});
  assert.equal(fs.readFileSync(path.join(folder, "a.txt"), "utf8"), "keep");
});

test("is fine without old files, and makes none", () => {
  assert.deepEqual(forget("crew", "room-1"), { ok: true });
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("leaves a broken or unrelated old file as it is", () => {
  for (const text of ["{oops", "[1]", "null", '{ "crew2": "/a" }']) {
    fs.writeFileSync(file("projectbinds.json"), text);
    assert.equal(forget("crew", "room-1").ok, true, text);
    assert.equal(fs.readFileSync(file("projectbinds.json"), "utf8"), text);
  }
});

test("says so when something stayed, and still tries the rest", () => {
  save("projectbinds.json", { crew: "/old" });
  save("hotbuilds.json", { crew: { game: "/dist" } });
  // A folder in the way of the temporary file makes the save fail.
  fs.mkdirSync(file("projectbinds.json.tmp"));
  assert.equal(forget("crew", "room-1").ok, false);
  assert.deepEqual(load("projectbinds.json"), { crew: "/old" });
  assert.deepEqual(load("hotbuilds.json"), {});
  assert.deepEqual(rooms, ["room-1"]);
});

test("refuses broken input", () => {
  save("projectbinds.json", { crew: "/old" });
  for (const args of [[], ["", "room"], [7, "room"], ["x".repeat(129), "room"], ["crew", { a: 1 }]]) {
    assert.equal(forget(...args).ok, false);
  }
  assert.deepEqual(rooms, []);
  assert.deepEqual(load("projectbinds.json"), { crew: "/old" });
});
