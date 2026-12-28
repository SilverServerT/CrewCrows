const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { afterEach, beforeEach, test } = require("node:test");
const assert = require("node:assert/strict");
const { registerRoomReaderIpc } = require("./roomReader.cjs");
const { forgetRooms, outboxDir, readingDir } = require("../roomReader.cjs");
const { saveChatImage } = require("../chatImageStore.cjs");

let root;
let profile;
const handlers = new Map();
const call = (channel, ...args) => handlers.get(channel)({}, ...args);
registerRoomReaderIpc({
  ipcHandle: (name, fn) => handlers.set(name, fn),
  userDataDir: () => profile,
});

const PNG = `data:image/png;base64,${Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(16),
]).toString("base64")}`;
const message = (uid, extra = {}) => ({
  uid,
  time: Date.UTC(2026, 11, 28, 14, 0),
  from: "Maya",
  text: `text ${uid}`,
  ...extra,
});
const append = (messages, crewId = "crew", channelId = "build-room") =>
  call("room-reader:append", { crewId, channelId, messages });
const file = (name = "crew.build-room.jsonl") => path.join(readingDir(profile), name);
const lines = (name) =>
  fs.readFileSync(file(name), "utf8").trim().split("\n").map((l) => JSON.parse(l));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "crew-reader-"));
  profile = path.join(root, "crewcrows");
  fs.mkdirSync(profile);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

test("saves who said what and when, outside the profile, for this user only", () => {
  assert.deepEqual(append([message("a", { here: true, via: "Sam", password: "x" })]), { ok: true, added: 1 });
  assert.deepEqual(lines(), [
    { uid: "a", at: "2026-12-28T14:00:00.000Z", from: "Maya", here: true, via: "Sam", text: "text a" },
  ]);
  assert.deepEqual(fs.readdirSync(profile), []);
  if (process.platform === "win32") return;
  assert.equal(fs.statSync(file()).mode & 0o777, 0o600);
  assert.equal(fs.statSync(readingDir(profile)).mode & 0o777, 0o700);
});

test("saves a message once, also after a restart", () => {
  append([message("a")]);
  assert.deepEqual(append([message("a"), message("b"), message("b")]), { ok: true, added: 1 });
  assert.deepEqual(lines().map((l) => l.uid), ["a", "b"]);
});

test("a line that was cut off does not swallow the next message", () => {
  append([message("a")]);
  fs.appendFileSync(file(), '{"uid":"b","te');
  append([message("b")]);
  assert.equal(JSON.parse(fs.readFileSync(file(), "utf8").trim().split("\n").at(-1)).uid, "b");
});

test("keeps its own copy of a picture", () => {
  const { ref } = saveChatImage(profile, PNG);
  append([message("a", { image: ref })]);
  const [{ picture }] = lines();
  assert.match(picture, /^pictures\/[a-f0-9]{64}\.png$/);
  assert.ok(fs.existsSync(path.join(readingDir(profile), picture)));
});

test("refuses names that are not a room, and skips broken messages", () => {
  for (const [crewId, channelId] of [["../x", "a"], ["a", "../../x"], ["a.b", "c"], ["", "a"], [null, "a"]]) {
    assert.equal(append([message("a")], crewId, channelId).ok, false);
  }
  assert.equal(call("room-reader:append", null).ok, false);
  assert.equal(append(Array(201).fill(message("a"))).ok, false);
  assert.deepEqual(
    append([null, message("../a"), message("c", { time: NaN }), message("d", { from: 3 }),
      message("e", { image: "crew-image://local/../../secret" })]),
    { ok: true, added: 1 },
  );
  assert.equal(lines()[0].picture, undefined);
});

test("says so when it cannot write", () => {
  fs.writeFileSync(readingDir(profile), "in the way");
  assert.equal(append([message("a")]).ok, false);
});

test("hands over what it wants to say once, oldest first, only for these rooms", () => {
  const box = outboxDir(profile);
  const put = (name, said, at) => {
    fs.mkdirSync(box, { recursive: true });
    fs.writeFileSync(path.join(box, name), said);
    fs.utimesSync(path.join(box, name), at, at);
  };
  const take = (channelIds) => call("room-reader:take-posts", { crewId: "crew", channelIds });
  assert.deepEqual(take(["build-room"]), []);
  put("crew.build-room.second-00.txt", "two", 20);
  put("crew.build-room.first-000.txt", " one\n", 10);
  put("crew.general.other-000.txt", "elsewhere", 5);
  put("crew2.build-room.other-000.txt", "other crew", 5);
  put("crew.build-room.toolong-0.txt", "x".repeat(2001), 30);
  put("crew.build-room.half.tmp", "still being written", 1);
  assert.deepEqual(take(["build-room"]), [
    { channelId: "build-room", uid: "first-000", text: "one" },
    { channelId: "build-room", uid: "second-00", text: "two" },
  ]);
  assert.deepEqual(take(["build-room"]), []);
  assert.deepEqual(fs.readdirSync(box).sort(), [
    "crew.build-room.half.tmp", "crew.general.other-000.txt", "crew2.build-room.other-000.txt",
  ]);
  assert.deepEqual(call("room-reader:take-posts", null), []);
});

test("forgets one room, or a whole crew, and no other", () => {
  const { ref } = saveChatImage(profile, PNG);
  append([message("a", { image: ref })]);
  append([message("b")], "crew", "general");
  append([message("c")], "crew2", "build-room");
  assert.equal(call("room-reader:forget", "crew", ""), false);
  assert.equal(call("room-reader:forget", "crew", "build-room"), true);
  assert.equal(fs.existsSync(file()), false);
  assert.deepEqual(fs.readdirSync(path.join(readingDir(profile), "pictures")), []);
  assert.equal(forgetRooms(profile, "crew"), true);
  assert.deepEqual(
    fs.readdirSync(readingDir(profile)).filter((n) => n.endsWith(".jsonl")),
    ["crew2.build-room.jsonl"],
  );
});
