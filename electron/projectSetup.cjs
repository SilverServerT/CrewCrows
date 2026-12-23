// Pure helpers for the "Join this project" clone flow: strict repo URL
// validation (mirrors src/lib/roomProject.ts parseRoomProject), safe
// destination folder names, fixed user-safe clone errors, and clone
// runner/cleanup. No renderer-supplied filesystem paths are accepted —
// the parent folder always comes from a main-process native dialog.

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const REPO_URL_MAX_LENGTH = 512;
const SCP_LIKE_RE = /^git@[A-Za-z0-9.-]+:[A-Za-z0-9._/-]+$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const DIR_NAME_MAX_LENGTH = 64;
const CLONE_TIMEOUT_MS = 120_000;
const CLONE_MAX_BUFFER = 1024 * 1024;

const MESSAGES = {
  "invalid-url":
    "That repo URL isn't valid for cloning — ask the room owner to fix it in the Project tab.",
  "invalid-crew": "Unknown crew for repo clone.",
  "invalid-channel": "Unknown room for repo clone.",
  exists:
    "A folder with that name already exists there. Choose another folder or use “Use existing folder…”.",
  "invalid-parent":
    "That folder can't be used — choose another folder to clone into.",
  auth:
    "Couldn't clone the repo — check your GitHub access and system git/SSH credentials. Choose another folder.",
  "not-found":
    "Couldn't find that repo — check the URL and your GitHub access. Choose another folder.",
  network:
    "Couldn't reach the repo host — check your connection, then choose another folder.",
  timeout:
    "Cloning took too long — check your connection and try again.",
  "git-missing":
    "git was not found on this device — install git, then try again.",
  "spawn-failed":
    "Couldn't start git — check your git install, then try again.",
  unknown:
    "Couldn't clone the repo — check your GitHub access and system git/SSH credentials. Choose another folder.",
};

/** Validate + normalize a clone repo URL with the same rules as parseRoomProject. */
function validateCloneRepoUrl(value) {
  if (typeof value !== "string") return null;
  if (CONTROL_CHARS_RE.test(value)) return null;
  const raw = value.trim();
  if (
    !raw ||
    raw.length > REPO_URL_MAX_LENGTH ||
    /\s/.test(raw)
  ) {
    return null;
  }
  if (SCP_LIKE_RE.test(raw)) return raw;
  try {
    const parsed = new URL(raw);
    if (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.hostname &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed.href.replace(/\/+$/, "");
    }
  } catch {
    // Invalid URL.
  }
  return null;
}

/** Derive a safe single-segment destination folder name from a repo URL. */
function safeRepoDirName(repoUrl) {
  const raw = typeof repoUrl === "string" ? repoUrl.trim() : "";
  let name = "";
  const scp = /^git@[A-Za-z0-9.-]+:([A-Za-z0-9._/-]+)$/.exec(raw);
  if (scp) {
    const segments = scp[1].split("/").filter(Boolean);
    name = segments[segments.length - 1] || "";
  } else {
    try {
      const parsed = new URL(raw);
      const segments = parsed.pathname.split("/").filter(Boolean);
      name = segments[segments.length - 1] || "";
    } catch {
      name = "";
    }
  }
  name = name.replace(/\.git$/i, "");
  name = name.replace(/[^A-Za-z0-9._-]/g, "");
  name = name.replace(/^\.+/, "").replace(/\.+$/, "");
  name = name.slice(0, DIR_NAME_MAX_LENGTH).replace(/\.+$/, "");
  if (!name || name === "." || name === "..") return "repo";
  return name;
}

/** Fixed, user-safe message per clone error code (never echoes stderr or paths). */
function messageForCode(code) {
  if (typeof code === "string" && MESSAGES[code]) return MESSAGES[code];
  return MESSAGES.unknown;
}

/** Map a failed git clone to a fixed safe error code. */
function classifyCloneError(error, stderr) {
  if (error && error.code === "ENOENT") return "git-missing";
  if (
    error &&
    (error.timedOut === true ||
      (error.killed &&
        (error.signal === "SIGTERM" || error.signal === "SIGKILL")))
  ) {
    return "timeout";
  }
  if (
    error &&
    typeof error.code !== "number" &&
    typeof error.code !== "string"
  ) {
    return "spawn-failed";
  }
  if (
    error &&
    typeof error.code === "string" &&
    error.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
  ) {
    return "spawn-failed";
  }
  if (
    error &&
    typeof error.code === "string" &&
    error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
  ) {
    return "unknown";
  }
  const text = String(stderr || "").toLowerCase();
  if (
    /permission denied|authentication failed|could not read (username|password)|terminal prompts disabled|invalid username or password|access denied|host key verification failed|\b403\b|\b401\b/.test(
      text,
    )
  ) {
    return "auth";
  }
  if (
    /repository not found|not found|does not appear to be a git repository|\b404\b/.test(
      text,
    )
  ) {
    return "not-found";
  }
  if (
    /could not resolve host|failed to connect|connection timed out|network is unreachable|unable to access|ssl|tls|connection reset|operation timed out/.test(
      text,
    )
  ) {
    return "network";
  }
  return "unknown";
}

async function pathExists(target) {
  try {
    await fs.promises.lstat(target);
    return true;
  } catch (err) {
    return Boolean(err && err.code !== "ENOENT");
  }
}

/**
 * Validate the dialog-chosen parent folder and derive the clone target.
 * Resolves {ok:true, dest, dirName} or {ok:false, code} with fixed codes.
 */
async function resolveCloneDestination(parentDir, repoUrl) {
  if (typeof parentDir !== "string" || !parentDir.trim()) {
    return { ok: false, code: "invalid-parent" };
  }
  let stat;
  try {
    stat = await fs.promises.stat(parentDir);
  } catch {
    return { ok: false, code: "invalid-parent" };
  }
  if (!stat.isDirectory()) {
    return { ok: false, code: "invalid-parent" };
  }
  const dirName = safeRepoDirName(repoUrl);
  const dest = path.join(parentDir, dirName);
  if (await pathExists(dest)) {
    return { ok: false, code: "exists" };
  }
  return { ok: true, dest, dirName };
}

/**
 * Run `git clone -- <repoUrl> <dest>` with fixed argv, no shell, prompt off.
 * Resolves {ok:true} or {ok:false, code} (raw stderr is never returned).
 */
function runGitClone({
  repoUrl,
  parentDir,
  dest,
  execFileImpl = execFile,
}) {
  return new Promise((resolve) => {
    execFileImpl(
      "git",
      ["clone", "--", repoUrl, dest],
      {
        shell: false,
        cwd: parentDir,
        timeout: CLONE_TIMEOUT_MS,
        maxBuffer: CLONE_MAX_BUFFER,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        windowsHide: true,
      },
      (error, _stdout, stderr) => {
        if (error) {
          resolve({
            ok: false,
            code: classifyCloneError(error, stderr),
          });
          return;
        }
        resolve({ ok: true });
      },
    );
  });
}

/** Best-effort removal of a failed clone, only when it did not exist before. */
async function safeRemovePartialClone(dest, existedBefore) {
  if (existedBefore || typeof dest !== "string" || !dest) return false;
  try {
    await fs.promises.rm(dest, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  MESSAGES,
  CLONE_TIMEOUT_MS,
  CLONE_MAX_BUFFER,
  validateCloneRepoUrl,
  safeRepoDirName,
  messageForCode,
  classifyCloneError,
  pathExists,
  resolveCloneDestination,
  runGitClone,
  safeRemovePartialClone,
};
