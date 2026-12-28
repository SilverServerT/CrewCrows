#!/usr/bin/env node
/**
 * Say something in a room PixelCrow may read, as silent text for everyone in
 * the crew:  say-room.mjs <room> <text>
 *
 * <room> is the file name in the reading folder without .jsonl, or only the
 * room id. The app picks the text up when its owner is in the crew; when it
 * does not within 15 seconds, the text is taken back and this fails.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { findRoom, readingDir, fail } from "./reading-folder.mjs";

const args = process.argv.slice(2);
const at = args.indexOf("--dir");
const dir = at < 0 ? readingDir() : args.splice(at, 2)[1];
const [wanted, ...words] = args;
const text = words.join(" ").trim();
if (!wanted || !text) fail("usage: say-room.mjs <room> <text>");
if (text.length > 2000) fail("that is longer than 2000 characters");

const room = findRoom(dir, wanted);
const outbox = path.join(dir, "outbox");
fs.mkdirSync(outbox, { recursive: true, mode: 0o700 });
const file = path.join(outbox, `${room}.${crypto.randomUUID()}`);
// Under its real name only when it is complete.
fs.writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
fs.renameSync(`${file}.tmp`, `${file}.txt`);

const deadline = Date.now() + Number(process.env.SAY_ROOM_WAIT_MS ?? 15_000);
while (fs.existsSync(`${file}.txt`) && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 200));
}
try {
  fs.unlinkSync(`${file}.txt`);
} catch {
  console.log(`Said in ${room}.`);
  process.exit(0);
}
fail("not said: Crew is closed, its owner is in no room, or the switch is off");
