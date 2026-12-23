// Local on-disk store for chat images.
//
// Images are content-addressed under <userData>/chat-images/<sha256>.<ext>
// and served back to the renderer through the privileged crew-image://
// scheme. Renderers never pass paths: saving hands over a bounded data URL,
// and reading only resolves a strict hash.filename under the pinned dir.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const SCHEME = "crew-image";
const IMAGE_DIR = "chat-images";
const MAX_DATA_URL_CHARS = 420_000;
const MAX_IMAGE_BYTES = 300_000;
const FILENAME_RE = /^[a-f0-9]{64}\.(?:jpg|png|webp)$/;

const MIME_TO_EXT = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const EXT_TO_MIME = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

function matchesMagic(buf, ext) {
  if (!buf || buf.length < 12) return false;
  if (ext === "jpg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (ext === "png") {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (ext === "webp") {
    return (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

/** Validate + decode a bounded image data URL. Null when rejected. */
function parseChatImageDataUrl(dataUrl) {
  if (typeof dataUrl !== "string" || dataUrl.length > MAX_DATA_URL_CHARS) {
    return null;
  }
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(
    dataUrl,
  );
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const ext = MIME_TO_EXT[mime];
  if (!ext) return null;
  const b64 = match[2].replace(/\s+/g, "");
  if (!b64 || b64.length % 4 !== 0) return null;
  let buf;
  try {
    buf = Buffer.from(b64, "base64");
  } catch {
    return null;
  }
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null;
  if (!matchesMagic(buf, ext)) return null;
  return { buf, mime, ext };
}

function imageDir(userDataDir) {
  return path.join(userDataDir, IMAGE_DIR);
}

function imageRefFor(filename) {
  return `${SCHEME}://local/${filename}`;
}

/** Persist a validated image data URL; returns {ok, ref} or {ok:false,error}. */
function saveChatImage(userDataDir, dataUrl) {
  const parsed = parseChatImageDataUrl(dataUrl);
  if (!parsed) return { ok: false, error: "Invalid or oversize chat image." };
  try {
    const dir = imageDir(userDataDir);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const hash = crypto.createHash("sha256").update(parsed.buf).digest("hex");
    const filename = `${hash}.${parsed.ext}`;
    const filePath = path.join(dir, filename);
    try {
      fs.writeFileSync(filePath, parsed.buf, { mode: 0o600, flag: "wx" });
    } catch (err) {
      if (!err || err.code !== "EEXIST") throw err;
      // Dedupe only against a regular existing file with the same bytes;
      // refuse symlinks/other file types planted in the image dir.
      const stat = fs.lstatSync(filePath);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        return { ok: false, error: "Could not save chat image." };
      }
      const existing = fs.readFileSync(filePath);
      if (!existing.equals(parsed.buf)) {
        return { ok: false, error: "Could not save chat image." };
      }
      try { fs.chmodSync(filePath, 0o600); } catch { /* best effort */ }
    }
    return { ok: true, ref: imageRefFor(filename) };
  } catch {
    return { ok: false, error: "Could not save chat image." };
  }
}

/** Resolve a crew-image://local/<hash.ext> URL to bytes. Null when invalid/missing. */
function readChatImage(userDataDir, requestUrl) {
  let url;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  if (
    url.protocol !== `${SCHEME}:` ||
    url.hostname !== "local" ||
    url.search ||
    url.hash
  ) {
    return null;
  }
  const match = /^\/([a-f0-9]{64}\.(?:jpg|png|webp))$/.exec(url.pathname);
  if (!match) return null;
  const filename = match[1];
  if (!FILENAME_RE.test(filename)) return null;
  const ext = filename.split(".").pop();
  const mime = EXT_TO_MIME[ext];
  if (!mime) return null;
  try {
    const dir = imageDir(userDataDir);
    const filePath = path.join(dir, filename);
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    const realDir = fs.realpathSync(dir);
    const realFile = fs.realpathSync(filePath);
    if (!realFile.startsWith(realDir + path.sep)) return null;
    const buf = fs.readFileSync(filePath);
    if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null;
    if (!matchesMagic(buf, ext)) return null;
    return { buf, mime };
  } catch {
    return null;
  }
}

/** Delete stored image files not referenced by any persisted chat history. */
function pruneChatImages(userDataDir, refs) {
  const keep = new Set();
  if (Array.isArray(refs)) {
    for (const ref of refs.slice(0, 5000)) {
      if (typeof ref !== "string" || ref.length > 200) continue;
      const prefix = `${SCHEME}://local/`;
      if (!ref.startsWith(prefix)) continue;
      const filename = ref.slice(prefix.length);
      if (FILENAME_RE.test(filename)) keep.add(filename);
    }
  }
  let removed = 0;
  try {
    const dir = imageDir(userDataDir);
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !FILENAME_RE.test(entry.name)) continue;
      if (keep.has(entry.name)) continue;
      try {
        fs.unlinkSync(path.join(dir, entry.name));
        removed += 1;
      } catch {
        // Best effort; locked/missing files stay.
      }
    }
  } catch {
    // No image directory yet.
  }
  return { ok: true, removed };
}

function protocolHandler(userDataDir) {
  return (request) => {
    const image = readChatImage(userDataDir, request && request.url);
    if (!image) {
      return new Response("Not found", {
        status: 404,
        headers: { "x-content-type-options": "nosniff" },
      });
    }
    return new Response(new Uint8Array(image.buf), {
      status: 200,
      headers: {
        "content-type": image.mime,
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=31536000, immutable",
      },
    });
  };
}

const MAX_DOWNLOAD_DATA_URL_CHARS = 12_000_000;
const MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024;
const DOWNLOAD_MIME_TO_EXT = {
  ...MIME_TO_EXT,
  "image/gif": "gif",
};

function downloadMagicMatches(buf, ext) {
  if (ext === "gif") {
    const head = buf.subarray(0, 6).toString("ascii");
    return head === "GIF87a" || head === "GIF89a";
  }
  return matchesMagic(buf, ext);
}

/**
 * Validate a renderer image data URL for "Save image as…" and build a safe
 * default filename (basename only, matching extension, no control chars).
 */
function prepareImageDownload(dataUrl, name) {
  if (
    typeof dataUrl !== "string" ||
    dataUrl.length > MAX_DOWNLOAD_DATA_URL_CHARS
  ) {
    return { ok: false, error: "Invalid or oversize image." };
  }
  const match =
    /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/.exec(
      dataUrl,
    );
  if (!match) return { ok: false, error: "Invalid or oversize image." };
  const mime = match[1].toLowerCase();
  const ext = DOWNLOAD_MIME_TO_EXT[mime];
  if (!ext) return { ok: false, error: "Invalid or oversize image." };
  const b64 = match[2].replace(/\s+/g, "");
  if (!b64 || b64.length % 4 !== 0) {
    return { ok: false, error: "Invalid or oversize image." };
  }
  let buf;
  try {
    buf = Buffer.from(b64, "base64");
  } catch {
    return { ok: false, error: "Invalid or oversize image." };
  }
  if (!buf.length || buf.length > MAX_DOWNLOAD_BYTES) {
    return { ok: false, error: "Invalid or oversize image." };
  }
  if (!downloadMagicMatches(buf, ext)) {
    return { ok: false, error: "Invalid or oversize image." };
  }
  let base =
    typeof name === "string"
      ? [...path.basename(name.replace(/\\/g, "/"))]
          .filter((ch) => {
            const code = ch.charCodeAt(0);
            return code > 0x1f && code !== 0x7f;
          })
          .join("")
          .trim()
          .slice(0, 120)
      : "";
  if (base === "." || base === "..") base = "";
  if (base) {
    base = base.replace(/\.(?:jpe?g|png|webp|gif)$/i, "");
  }
  if (!base) base = "image";
  return { ok: true, buf, mime, ext, filename: `${base}.${ext}` };
}

module.exports = {
  SCHEME,
  IMAGE_DIR,
  MAX_DATA_URL_CHARS,
  MAX_IMAGE_BYTES,
  MAX_DOWNLOAD_DATA_URL_CHARS,
  MAX_DOWNLOAD_BYTES,
  parseChatImageDataUrl,
  prepareImageDownload,
  saveChatImage,
  pruneChatImages,
  readChatImage,
  protocolHandler,
};
