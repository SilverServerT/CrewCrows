// The rooms an outside AI (PixelCrow) may read: new messages, one JSON object
// per line, in a folder of their own. The folder sits next to the app's profile
// and never in it: the profile holds room passwords, and the reader must not
// need to go there.
const fs = require("node:fs");
const path = require("node:path");
const { readChatImage } = require("./chatImageStore.cjs");

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const UID_RE = /^[A-Za-z0-9._:-]{1,96}$/;
const IMAGE_REF_RE = /^crew-image:\/\/local\/([a-f0-9]{64}\.(?:jpg|png|webp))$/;
const MAX_LINES = 200;
const MAX_TEXT = 20_000;
const MAX_NAME = 200;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

const readingDir = (userDataDir) => `${userDataDir}-reading`;

const text = (value, max) =>
  typeof value === "string" ? value.slice(0, max) : "";

function roomFile(userDataDir, crewId, channelId) {
  if (typeof crewId !== "string" || !ID_RE.test(crewId)) return null;
  if (typeof channelId !== "string" || !ID_RE.test(channelId)) return null;
  // A dot is in neither id, so two rooms never share a file.
  return path.join(readingDir(userDataDir), `${crewId}.${channelId}.jsonl`);
}

/** Only fields we know, bounded. Null when it is not a message. */
function cleanMessage(message) {
  if (!message || typeof message !== "object") return null;
  if (typeof message.uid !== "string" || !UID_RE.test(message.uid)) return null;
  if (!Number.isFinite(message.time) || Math.abs(message.time) > 8.64e15) return null;
  const from = text(message.from, MAX_NAME);
  if (!from) return null;
  const via = text(message.via, MAX_NAME);
  return {
    uid: message.uid,
    at: new Date(message.time).toISOString(),
    from,
    ...(message.here === true ? { here: true } : {}),
    ...(via ? { via } : {}),
    text: text(message.text, MAX_TEXT),
  };
}

/** Copy a stored chat picture: the app deletes its own once chat is full. */
function copyPicture(userDataDir, ref) {
  const name = typeof ref === "string" ? IMAGE_REF_RE.exec(ref)?.[1] : null;
  const image = name ? readChatImage(userDataDir, ref) : null;
  if (!image) return null;
  const dir = path.join(readingDir(userDataDir), "pictures");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(path.join(dir, name), image.buf, { mode: 0o600, flag: "wx" });
  } catch (err) {
    if (err?.code !== "EEXIST") throw err; // Same name is the same picture.
  }
  return `pictures/${name}`;
}

function savedText(file) {
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error("not a file");
    return fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") return "";
    throw err;
  }
}

function savedUids(saved) {
  const uids = new Set();
  for (const line of saved.split("\n")) {
    try {
      uids.add(JSON.parse(line).uid);
    } catch {
      // Empty, or cut off when the computer stopped: not a saved message.
    }
  }
  return uids;
}

/** Add the messages that are not in the room's file yet. */
function appendRoomMessages(userDataDir, { crewId, channelId, messages } = {}) {
  const file = roomFile(userDataDir, crewId, channelId);
  if (!file || !Array.isArray(messages) || messages.length > MAX_LINES) {
    return { ok: false, error: "Unknown room." };
  }
  try {
    fs.mkdirSync(readingDir(userDataDir), { recursive: true, mode: 0o700 });
    const saved = savedText(file);
    if (Buffer.byteLength(saved) > MAX_FILE_BYTES) {
      return { ok: false, error: "The file for PixelCrow is full." };
    }
    const known = savedUids(saved);
    const lines = [];
    for (const message of messages) {
      const clean = cleanMessage(message);
      if (!clean || known.has(clean.uid)) continue;
      known.add(clean.uid);
      const picture = message.image
        ? copyPicture(userDataDir, message.image)
        : null;
      lines.push(JSON.stringify(picture ? { ...clean, picture } : clean));
    }
    if (lines.length) {
      const cutOff = saved !== "" && !saved.endsWith("\n");
      fs.appendFileSync(file, `${cutOff ? "\n" : ""}${lines.join("\n")}\n`, {
        mode: 0o600,
      });
    }
    return { ok: true, added: lines.length };
  } catch {
    return { ok: false, error: "Couldn't save messages for PixelCrow." };
  }
}

const outboxDir = (userDataDir) => path.join(readingDir(userDataDir), "outbox");
const POST_RE = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9-]{8,64})\.txt$/;
const MAX_POST = 2_000;
const MAX_POSTS = 5;

/**
 * What PixelCrow wants to say in these rooms, oldest first. Each is taken out
 * of the outbox, so it is said once; its writer (scripts/say-room.mjs) sees by
 * that that it was picked up. Text for other rooms stays where it is.
 */
function takeRoomPosts(userDataDir, { crewId, channelIds } = {}) {
  if (!Array.isArray(channelIds)) return [];
  const dir = outboxDir(userDataDir);
  try {
    const posts = fs
      .readdirSync(dir)
      .flatMap((name) => {
        const [, crew, channelId, uid] = POST_RE.exec(name) ?? [];
        if (!uid || crew !== crewId || !channelIds.includes(channelId)) return [];
        const file = path.join(dir, name);
        const stat = fs.lstatSync(file);
        return [{ file, channelId, uid, stat }];
      })
      .sort((a, b) => a.stat.mtimeMs - b.stat.mtimeMs)
      .slice(0, MAX_POSTS);
    return posts.flatMap(({ file, channelId, uid, stat }) => {
      const said =
        stat.isFile() && stat.size <= MAX_POST * 4
          ? fs.readFileSync(file, "utf8").trim()
          : "";
      fs.unlinkSync(file);
      return said && said.length <= MAX_POST ? [{ channelId, uid, text: said }] : [];
    });
  } catch {
    return []; // No outbox yet, or its writer just took something back.
  }
}

/** Delete what was saved of one room, or of every room of a crew. */
function forgetRooms(userDataDir, crewId, channelId) {
  if (typeof crewId !== "string" || !ID_RE.test(crewId)) return true;
  const dir = readingDir(userDataDir);
  try {
    const rooms = fs.readdirSync(dir).filter((name) => name.endsWith(".jsonl"));
    const gone = rooms.filter((name) =>
      channelId === undefined
        ? name.startsWith(`${crewId}.`)
        : name === `${crewId}.${channelId}.jsonl`,
    );
    for (const name of gone) {
      fs.unlinkSync(path.join(dir, name));
      // How far the reader had come (scripts/read-room.mjs).
      fs.rmSync(path.join(dir, name.replace(/jsonl$/, "done")), { force: true });
    }
    if (gone.length) dropUnusedPictures(dir, rooms.filter((n) => !gone.includes(n)));
    return true;
  } catch (err) {
    return err?.code === "ENOENT";
  }
}

function dropUnusedPictures(dir, rooms) {
  const used = rooms.map((name) => savedText(path.join(dir, name))).join("\n");
  const pictures = path.join(dir, "pictures");
  if (!fs.existsSync(pictures)) return;
  for (const name of fs.readdirSync(pictures)) {
    if (!used.includes(name)) fs.unlinkSync(path.join(pictures, name));
  }
}

module.exports = { appendRoomMessages, forgetRooms, outboxDir, readingDir, takeRoomPosts };
