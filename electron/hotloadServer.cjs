// Hotload builds v1 (docs/hotload-design.md): each device's own main
// process serves its OWN local copy of a designated build directory on
// loopback. Bytes never travel over the Crew transport — replica
// propagation is the existing git bind/sync; this module only announces
// identity (content-hash buildId) and serves the local replica.
// Security posture: 127.0.0.1 ephemeral port, per-session 128-bit path
// token (returned only to the owning renderer, never logged), GET/HEAD
// only, no cookies / no CORS, strict CSP, path + symlink containment,
// caps enforced at scan. The iframe sandbox (renderer side) is the
// isolation boundary; CSP is defense-in-depth.
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const MAX_FILES = 500;
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const DEFAULT_LIMITS = { maxFiles: MAX_FILES, maxTotal: MAX_TOTAL_BYTES, maxFile: MAX_FILE_BYTES };
// Topic slug grammar — mirror of LIVE_PREVIEW_TOPIC_RE (src/lib/livePreview.ts).
const SLUG_RE = /^[a-z0-9][a-z0-9/_-]{0,63}$/;
const TOKEN_RE = /^[a-f0-9]{32}$/;
// buildId = first 16 hex chars of the content hash.
const BUILD_ID_RE = /^[a-f0-9]{16}$/;

function isValidToken(value) {
  return typeof value === "string" && TOKEN_RE.test(value);
}

function generateToken() {
  return crypto.randomBytes(16).toString("hex");
}

function isValidBuildId(value) {
  return typeof value === "string" && BUILD_ID_RE.test(value);
}

// Content-Security-Policy on every response (design §5, with one
// rig-proven correction). 'unsafe-inline' and 'unsafe-eval' are
// required for typical game/demo bundles; the iframe sandbox without
// allow-same-origin is the boundary, CSP only narrows network
// exfil/beaconing. NOTE: no `frame-ancestors 'self'` — the embedding
// app runs on a DIFFERENT origin (vite dev port, or the packaged app
// scheme) than this session's loopback port, so 'self' refuses the
// app's own embed (rig-verified blank frame). The sandbox (opaque
// origin, no top-navigation) is what protects the parent; the token
// path means only this device's renderer can address the session.
const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".wasm": "application/wasm",
  ".xml": "application/xml",
};

function mimeFor(relPath) {
  const ext = path.posix.extname(String(relPath || "")).toLowerCase();
  return MIME_TYPES[ext] || "application/octet-stream";
}

function hotError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function sha256Hex(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

/**
 * Deterministic content hash over (relpath, size, sha256(fileBytes))
 * entries: sorted by relpath (posix separators), each entry feeding
 * `${rel}\0${size}\0${sha256}\n` into one sha256; buildId is its first
 * 16 hex chars. Pure — same entries in any input order give the same id.
 * Hashing is over RAW bytes: a CRLF<->LF conversion changes the id
 * (v1 accepts this; honest "sync needed" chip rather than a manifest).
 */
function computeBuildIdFromEntries(entries) {
  const sorted = [...(entries || [])].sort((a, b) =>
    a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0,
  );
  const hash = crypto.createHash("sha256");
  for (const entry of sorted) {
    hash.update(`${entry.rel}\0${entry.size}\0${entry.sha256}\n`, "utf8");
  }
  return hash.digest("hex").slice(0, 16);
}

/**
 * Walk a designated build dir (read-only) and hash it. Excludes NOTHING
 * in the dir; a top-level `.git`/`node_modules` means a repo/project
 * root was picked instead of a build output dir, so it is refused.
 * Symlinks anywhere are refused. Throws coded errors with fixed
 * user-safe messages (never raw paths).
 */
async function scanDir(dir, limits) {
  const lim = { ...DEFAULT_LIMITS, ...(limits || {}) };
  let root;
  try {
    root = await fs.promises.realpath(dir);
  } catch {
    throw hotError("not-found", "That build folder couldn't be read.");
  }
  let rootStat;
  try {
    rootStat = await fs.promises.stat(root);
  } catch {
    throw hotError("not-found", "That build folder couldn't be read.");
  }
  if (!rootStat.isDirectory()) {
    throw hotError("not-dir", "Pick a folder, not a file.");
  }
  const topNames = await fs.promises.readdir(root);
  if (topNames.includes(".git") || topNames.includes("node_modules")) {
    throw hotError(
      "repo-root",
      "That looks like a repo or project root — use the build output folder (built output with index.html at its top).",
    );
  }
  if (!topNames.includes("index.html")) {
    throw hotError(
      "missing-index",
      "No index.html at the top of that folder — hotload needs a static build output folder.",
    );
  }

  const files = [];
  let totalBytes = 0;
  async function walk(absDir, relDir) {
    const names = (await fs.promises.readdir(absDir)).sort();
    for (const name of names) {
      const abs = path.join(absDir, name);
      const rel = relDir ? `${relDir}/${name}` : name;
      const st = await fs.promises.lstat(abs);
      if (st.isSymbolicLink()) {
        throw hotError(
          "symlink",
          "Build folders with symlinks aren't served — replace links with real files, then retry.",
        );
      }
      if (st.isDirectory()) {
        await walk(abs, rel);
        continue;
      }
      if (!st.isFile()) continue;
      if (st.size > lim.maxFile) {
        throw hotError(
          "file-too-large",
          "One file in that build is over the 25MB hotload limit.",
        );
      }
      files.push({ rel, size: st.size, abs });
      totalBytes += st.size;
      if (files.length > lim.maxFiles) {
        throw hotError(
          "too-many-files",
          `That build has more than ${lim.maxFiles} files — hotload serves up to ${lim.maxFiles}.`,
        );
      }
      if (totalBytes > lim.maxTotal) {
        throw hotError(
          "too-large",
          "That build is over the 100MB hotload limit.",
        );
      }
    }
  }
  await walk(root, "");
  for (const file of files) {
    file.sha256 = sha256Hex(await fs.promises.readFile(file.abs));
    delete file.abs;
  }
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return {
    root,
    name: path.basename(root),
    files,
    fileCount: files.length,
    totalBytes,
    buildId: computeBuildIdFromEntries(files),
  };
}

/**
 * Cheap look at every file's size and times (null on error). `newest` is the
 * latest change. The change time also moves when a tool puts back an old
 * modified time.
 */
function dirState(root) {
  try {
    const parts = [];
    let newest = 0;
    let visited = 0;
    const walk = (absDir, relDir) => {
      const names = fs.readdirSync(absDir).sort();
      for (const name of names) {
        visited += 1;
        if (visited > 2000) throw new Error("too many entries");
        const abs = path.join(absDir, name);
        const rel = relDir ? `${relDir}/${name}` : name;
        const st = fs.lstatSync(abs);
        newest = Math.max(newest, st.mtimeMs, st.ctimeMs);
        if (st.isSymbolicLink()) {
          parts.push(`${rel}:link`);
        } else if (st.isDirectory()) {
          parts.push(`${rel}/`);
          walk(abs, rel);
        } else if (st.isFile()) {
          parts.push(`${rel}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`);
        }
      }
    };
    walk(root, "");
    return { signature: parts.join("\n"), newest };
  } catch {
    return null;
  }
}

/** Stat signature for the watcher stability gate (null on error). */
function dirSignature(root) {
  return dirState(root)?.signature ?? null;
}

/** File times are coarse: a newer build could change again unnoticed. */
const SETTLED_MS = 2000;
const MAX_REMEMBERED = 8;

/**
 * `scanDir` for repeated checks of the same folders: reads the files again
 * only when a size or time changed. Serving a build must use `scanDir`.
 */
function createBuildCheck(scanBuild = scanDir) {
  const known = new Map(); // folder -> { signature, scan }
  return async function checkBuild(dir) {
    const state = dirState(dir);
    const last = known.get(dir);
    if (state && last?.signature === state.signature) return last.scan;
    known.delete(dir);
    const startedAt = Date.now();
    const scan = await scanBuild(dir);
    if (state && startedAt - state.newest > SETTLED_MS) {
      known.set(dir, { signature: state.signature, scan });
      if (known.size > MAX_REMEMBERED) known.delete(known.keys().next().value);
    }
    return scan;
  };
}

/**
 * Pure path decision for one request pathname (already URL-parsed by
 * the caller, so dot segments are normalized away there; encoded
 * tricks are decoded once here and rejected). Returns the relative
 * posix path under the session dir ("" = dir root), or null → 404.
 * Requires the exact `/hot/<token>` prefix.
 */
function decideServePath(token, pathname) {
  if (!isValidToken(token) || typeof pathname !== "string") return null;
  const prefix = `/hot/${token}`;
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null;
  const rest = pathname.slice(prefix.length).replace(/^\//, "");
  if (!rest) return "";
  let decoded;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return null;
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return null;
  const segments = decoded.split("/").filter((s) => s !== "" && s !== ".");
  if (segments.some((s) => s === "..")) return null;
  return segments.join("/");
}

/** Pure containment: resolved candidate must stay under rootReal. */
function resolveServeFile(rootReal, rel) {
  const candidate = path.resolve(rootReal, ...(rel ? rel.split("/") : []));
  if (candidate !== rootReal && !candidate.startsWith(rootReal + path.sep)) {
    return null;
  }
  return candidate;
}

function sendText(res, status, text) {
  if (!res || res.destroyed || res.writableEnded) return;
  const body = Buffer.from(text, "utf8");
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": body.length,
    "Content-Security-Policy": CSP_HEADER,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

/**
 * One loopback static server per session (fresh origin per session).
 * Watches the dir (fs.watch recursive + 1.5s poll fallback), debounces
 * 400ms, requires the stat signature stable across two scans 250ms
 * apart, then re-hashes and reports a changed buildId via onChanged —
 * the half-written-artifact guard for non-atomic build writes.
 */
class HotSession {
  constructor(dir, opts = {}) {
    this.dirInput = dir;
    this.onChanged = typeof opts.onChanged === "function" ? opts.onChanged : null;
    this.root = null;
    this.token = null;
    this.port = null;
    this.server = null;
    this.watcher = null;
    this.pollTimer = null;
    this.debounceTimer = null;
    this.stableTimer = null;
    this.lastSignature = null;
    this.buildId = null;
    this.fileCount = 0;
    this.totalBytes = 0;
    this.name = "";
    this.stopped = false;
  }

  async start() {
    const scan = await scanDir(this.dirInput);
    this.root = scan.root;
    this.name = scan.name;
    this.buildId = scan.buildId;
    this.fileCount = scan.fileCount;
    this.totalBytes = scan.totalBytes;
    this.lastSignature = dirSignature(this.root);
    this.token = generateToken();
    this.server = http.createServer((req, res) => {
      this.handleRequest(req, res).catch(() => {
        try {
          if (!res.headersSent) sendText(res, 404, "Not found");
          else if (!res.destroyed) res.destroy();
        } catch {
          // Response already closed.
        }
      });
    });
    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", resolve);
      this.server.on("error", () => {});
    });
    this.port = this.server.address().port;
    this.startWatching();
    return {
      port: this.port,
      buildId: this.buildId,
      fileCount: this.fileCount,
      totalBytes: this.totalBytes,
      name: this.name,
    };
  }

  startWatching() {
    try {
      this.watcher = fs.watch(this.root, { recursive: true }, () => {
        this.scheduleSettle();
      });
      this.watcher.on("error", () => {
        try { this.watcher.close(); } catch { /* already gone */ }
        this.watcher = null;
      });
    } catch {
      // Recursive watch unsupported here: the poll below is the fallback.
      this.watcher = null;
    }
    this.pollTimer = setInterval(() => {
      if (this.stopped) return;
      const sig = dirSignature(this.root);
      if (sig !== null && sig !== this.lastSignature) this.scheduleSettle();
    }, 1500);
    if (typeof this.pollTimer.unref === "function") this.pollTimer.unref();
  }

  scheduleSettle() {
    if (this.stopped) return;
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => this.settleCheck(), 400);
    if (typeof this.debounceTimer.unref === "function") this.debounceTimer.unref();
  }

  async settleCheck() {
    if (this.stopped) return;
    const first = dirSignature(this.root);
    if (first === null) return;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        this.stableResolve = null;
        resolve();
      };
      this.stableResolve = finish;
      this.stableTimer = setTimeout(finish, 250);
      if (typeof this.stableTimer.unref === "function") this.stableTimer.unref();
    });
    if (this.stopped) return;
    const second = dirSignature(this.root);
    if (second === null || second !== first) {
      // Still being written: retry shortly instead of serving a torn tree
      // as "the build" (the next settled event fixes transient breakage).
      this.scheduleSettle();
      return;
    }
    this.lastSignature = second;
    let scan;
    try {
      scan = await scanDir(this.root);
    } catch {
      return; // Mid-rebuild invalid tree; keep serving, next event retries.
    }
    if (this.stopped) return;
    this.fileCount = scan.fileCount;
    this.totalBytes = scan.totalBytes;
    if (scan.buildId !== this.buildId) {
      this.buildId = scan.buildId;
      if (this.onChanged) {
        try {
          this.onChanged({
            buildId: this.buildId,
            fileCount: this.fileCount,
            totalBytes: this.totalBytes,
          });
        } catch {
          // Renderer gone; serving continues.
        }
      }
    }
  }

  async handleRequest(req, res) {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") {
        sendText(res, 405, "Method not allowed");
        return;
      }
      let pathname;
      try {
        pathname = new URL(req.url, "http://127.0.0.1").pathname;
      } catch {
        sendText(res, 404, "Not found");
        return;
      }
      const rel = decideServePath(this.token, pathname);
      if (rel === null) {
        sendText(res, 404, "Not found");
        return;
      }
      let fileRel = rel === "" ? "index.html" : rel;
      let candidate = resolveServeFile(this.root, fileRel);
      if (!candidate) {
        sendText(res, 404, "Not found");
        return;
      }
      // Directory → its index.html, else 404 (never a listing).
      let st = await fs.promises.lstat(candidate).catch(() => null);
      if (st && st.isDirectory()) {
        fileRel = fileRel === "index.html" && rel === "" ? "index.html" : `${fileRel}/index.html`;
        candidate = resolveServeFile(this.root, fileRel);
        if (!candidate) {
          sendText(res, 404, "Not found");
          return;
        }
        st = await fs.promises.lstat(candidate).catch(() => null);
      }
      if (!st || !st.isFile() || st.isSymbolicLink()) {
        sendText(res, 404, "Not found");
        return;
      }
      // Symlink-escape guard: the real path must stay under the root.
      const real = await fs.promises.realpath(candidate).catch(() => null);
      if (!real || (real !== this.root && !real.startsWith(this.root + path.sep))) {
        sendText(res, 404, "Not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": mimeFor(fileRel),
        "Content-Length": st.size,
        "Content-Security-Policy": CSP_HEADER,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      });
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      const stream = fs.createReadStream(real);
      stream.on("error", () => res.destroy());
      stream.pipe(res);
    } catch {
      if (!res.headersSent) sendText(res, 404, "Not found");
      else res.destroy();
    }
  }

  stop() {
    this.stopped = true;
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (this.stableTimer) clearTimeout(this.stableTimer);
    if (this.stableResolve) {
      const resolve = this.stableResolve;
      this.stableResolve = null;
      resolve();
    }
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.watcher) {
      try { this.watcher.close(); } catch { /* already gone */ }
      this.watcher = null;
    }
    if (this.server) {
      const server = this.server;
      this.server = null;
      try { server.close(); } catch { /* already gone */ }
      if (typeof server.closeAllConnections === "function") {
        try { server.closeAllConnections(); } catch { /* best effort */ }
      }
    }
  }
}

module.exports = {
  MAX_FILES,
  MAX_TOTAL_BYTES,
  MAX_FILE_BYTES,
  SLUG_RE,
  TOKEN_RE,
  BUILD_ID_RE,
  CSP_HEADER,
  MIME_TYPES,
  HotSession,
  computeBuildIdFromEntries,
  createBuildCheck,
  decideServePath,
  dirSignature,
  generateToken,
  isValidBuildId,
  isValidToken,
  mimeFor,
  resolveServeFile,
  scanDir,
};
