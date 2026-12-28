import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

const SCRIPT = fileURLToPath(new URL("./read-room.mjs", import.meta.url));
let dir;
const run = (...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args, "--dir", dir], { encoding: "utf8" });
  return { ...r, uids: r.stdout.trim().split("\n").filter(Boolean).map((l) => l.startsWith("{") ? JSON.parse(l).uid : l) };
};
const add = (room, ...uids) =>
  fs.appendFileSync(path.join(dir, `${room}.jsonl`), uids.map((uid) => `${JSON.stringify({ uid })}\n`).join(""));

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "crew-read-room-")); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test("gives what is new since the last one that was handled", () => {
  add("crew.build-room", "a", "b", "c");
  assert.deepEqual(run("build-room").uids, ["a", "b", "c"]);
  assert.equal(run("build-room", "--done", "b").status, 0);
  add("crew.build-room", "d");
  assert.deepEqual(run("build-room").uids, ["c", "d"]);
  assert.deepEqual(run("build-room", "--all").uids, ["a", "b", "c", "d"]);
  assert.deepEqual(run().uids, ["crew.build-room: 2 new"]);
});

test("skips a line that was cut off", () => {
  add("crew.build-room", "a");
  fs.appendFileSync(path.join(dir, "crew.build-room.jsonl"), '{"uid":"b"');
  assert.deepEqual(run("build-room").uids, ["a"]);
});

test("fails clearly on an unknown room, an unknown message or two matches", () => {
  assert.equal(run("build-room").status, 1);
  add("crew.build-room", "a");
  assert.equal(run("build-room", "--done", "zzz").status, 1);
  add("crew2.build-room", "a");
  assert.equal(run("build-room").status, 1);
  assert.equal(run("crew.build-room").status, 0);
});

const SAY = fileURLToPath(new URL("./say-room.mjs", import.meta.url));
const sayArgs = (...args) => [process.execPath, [SAY, ...args, "--dir", dir]];
const outbox = () => fs.readdirSync(path.join(dir, "outbox"));

test("says something once Crew takes it, and takes it back when nobody does", async () => {
  add("crew.build-room", "a");
  const env = { ...process.env, SAY_ROOM_WAIT_MS: "300" };
  const [cmd, args] = sayArgs("build-room", "hello", "crows");
  assert.equal(spawnSync(cmd, args, { env }).status, 1);
  assert.deepEqual(outbox(), []);

  const child = spawn(cmd, args);
  const done = new Promise((resolve) => child.on("exit", resolve));
  let file;
  while (!(file = outbox().find((n) => n.endsWith(".txt")))) await new Promise((r) => setTimeout(r, 20));
  assert.match(file, /^crew\.build-room\.[a-f0-9-]{36}\.txt$/);
  assert.equal(fs.readFileSync(path.join(dir, "outbox", file), "utf8"), "hello crows");
  fs.unlinkSync(path.join(dir, "outbox", file));
  assert.equal(await done, 0);
});

test("says nothing in a room that is not read", () => {
  const [cmd, args] = sayArgs("general", "hello");
  assert.equal(spawnSync(cmd, args).status, 1);
  assert.equal(fs.existsSync(path.join(dir, "outbox")), false);
});
