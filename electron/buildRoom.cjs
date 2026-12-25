// Safe build-room repo operations (pure Node, no Electron imports).
// Every path is resolved relative to the main-side bound repo root and
// verified with realpath so symlinks can never escape the repo. Errors
// carry stable `.code` values and fixed user-safe messages only — never
// absolute paths. Commands run via execFile argv (never a shell).

const { execFile, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { killIfStuck } = require("./killIfStuck.cjs");
const { isSecretPath, isWindowsAlias } = require("./secretFiles.cjs");
const { envWithoutSecrets } = require("./commandEnv.cjs");

const MAX_READ_BYTES = 65536;
const MAX_WRITE_BYTES = 262144;
const MAX_LIST_ENTRIES = 200;
const MAX_REL_PATH_LENGTH = 4096;
const MAX_ARGV_ARGS = 16;
const MAX_ARGV_LENGTH = 256;
const BUILD_DEFAULT_TIMEOUT_MS = 180_000;
const BUILD_MIN_TIMEOUT_MS = 50;
const BUILD_MAX_TIMEOUT_MS = 600_000;
const BUILD_OUTPUT_TAIL = 4000;
const BUILD_MAX_BUFFER = 4 * 1024 * 1024;

/** Files of hook tools, which start commands from their own fixed place. */
const HOOK_TOOL_RE =
  /^(\.husky([/\\]|$)|\.?lefthook(-local)?\.(ya?ml|toml|json)$|\.pre-commit-config\.yaml$)/i;
const GIT_CONFIG_TIMEOUT_MS = 5000;

const MESSAGES = {
  "invalid-repo": "The project folder couldn't be read.",
  "invalid-path": "That path isn't allowed — use a relative path inside the project.",
  "path-escape": "That path points outside the project folder.",
  "secret-file":
    "That file can hold passwords or keys, so agents can't open or change it.",
  "installed-package":
    "Installed packages can't be changed from here — change package.json instead.",
  "hook-file":
    "Git hooks run commands on the owner's computer, so agents can't change them. Ask the owner.",
  "not-found": "That file or folder doesn't exist.",
  "is-directory": "That path is a folder, not a file.",
  "not-directory": "That path isn't a folder.",
  "not-file": "That path isn't a regular file.",
  binary: "That file looks binary and can't be shown as text.",
  "too-large": "That file is too large to edit here.",
  "invalid-text": "File content must be text within the size limit.",
  "list-failed": "Couldn't list the project files.",
  "read-failed": "Couldn't read that file.",
  "write-failed": "Couldn't save that file.",
  "invalid-argv":
    "That build command is invalid — use an argv list within the size limits.",
  "spawn-failed": "Couldn't start that build command.",
  "not-allowed": "That command isn't allowed on this device.",
  "invalid-output-dir":
    "Build output folder must be a relative folder inside the project.",
  "output-not-found": "That build output folder couldn't be read.",
  "output-not-dir": "That build output path isn't a folder.",
  failed: "That project operation failed.",
};

function buildError(code) {
  const err = new Error(messageForCode(code));
  err.code = code;
  return err;
}

/** Fixed user-safe message for a build-room error code. */
function messageForCode(code) {
  if (typeof code === "string" && MESSAGES[code]) {
    return MESSAGES[code];
  }
  return MESSAGES.failed;
}

function failure(err) {
  const code =
    typeof err?.code === "string" && err.code ? err.code : "failed";
  return { ok: false, code, error: messageForCode(code) };
}

function failCode(code) {
  return { ok: false, code, error: messageForCode(code) };
}

function isInside(root, target) {
  return target === root || target.startsWith(root + path.sep);
}

/** Reject real paths that resolve into the repo's .git directory (or equal it). */
function assertNotGitPath(repoReal, realTarget) {
  const gitDir = path.join(repoReal, ".git");
  let realGit = gitDir;
  try {
    realGit = fs.realpathSync(gitDir);
  } catch {
    // No .git yet (plain fixture folder) — still reject any .git segment.
  }
  if (
    isInside(gitDir, realTarget) ||
    isInside(realGit, realTarget) ||
    realTarget === gitDir ||
    realTarget === realGit
  ) {
    throw buildError("invalid-path");
  }
  const rel = path.relative(repoReal, realTarget);
  if (
    rel === ".git" ||
    rel.startsWith(".git" + path.sep) ||
    rel.split(path.sep).some((part) => part.toLowerCase() === ".git")
  ) {
    throw buildError("invalid-path");
  }
  const relReal = path.relative(realGit, realTarget);
  if (
    relReal === "" ||
    (!relReal.startsWith(".." + path.sep) && relReal !== ".." && !path.isAbsolute(relReal))
  ) {
    throw buildError("invalid-path");
  }
}

/** Paths no agent may use, whatever link led there. `target` lies in the repo. */
function assertAllowedPath(repoReal, target, forWrite) {
  const rel = path.relative(repoReal, target);
  if (isSecretPath(rel)) throw buildError("secret-file");
  const inPackages = rel
    .split(path.sep)
    .some((part) => part.toLowerCase() === "node_modules");
  // A verify before landing runs with a copy of these.
  if (forWrite && inPackages) throw buildError("installed-package");
}

/** The project folder git takes its hooks from; null when it isn't one. */
function hooksFolder(repoReal) {
  const { stdout } = spawnSync(
    "git",
    ["-C", repoReal, "config", "--type=path", "--get", "core.hooksPath"],
    { encoding: "utf8", timeout: GIT_CONFIG_TIMEOUT_MS, windowsHide: true },
  );
  const set = (stdout ?? "").replace(/\r?\n$/, "");
  if (!set) return null;
  let folder = path.resolve(repoReal, set);
  try {
    folder = fs.realpathSync(folder);
  } catch {
    // Not made yet.
  }
  return folder !== repoReal && isInside(repoReal, folder) ? folder : null;
}

/** Hooks also run when the owner syncs or lands, so no agent may write them. */
function isHookFile(repoReal, target, hooks) {
  if (HOOK_TOOL_RE.test(path.relative(repoReal, target))) return true;
  return hooks !== null && isInside(hooks.toLowerCase(), target.toLowerCase());
}

function realRepoRoot(repoPath) {
  if (
    typeof repoPath !== "string" ||
    !repoPath ||
    repoPath.includes("\0")
  ) {
    throw buildError("invalid-repo");
  }
  let real;
  try {
    real = fs.realpathSync(repoPath);
  } catch {
    throw buildError("invalid-repo");
  }
  let stat;
  try {
    stat = fs.statSync(real);
  } catch {
    throw buildError("invalid-repo");
  }
  if (!stat.isDirectory()) throw buildError("invalid-repo");
  return real;
}

function normalizeRelPath(relPath, allowRoot) {
  if (typeof relPath !== "string") throw buildError("invalid-path");
  if (relPath.length > MAX_REL_PATH_LENGTH) throw buildError("invalid-path");
  if (relPath.includes("\0") || relPath.includes("\\")) {
    throw buildError("invalid-path");
  }
  if (path.isAbsolute(relPath) || /^[A-Za-z]:/.test(relPath)) {
    throw buildError("invalid-path");
  }
  let trimmed = relPath;
  while (trimmed.endsWith("/")) trimmed = trimmed.slice(0, -1);
  if (trimmed === "") {
    if (!allowRoot) throw buildError("invalid-path");
    return [];
  }
  const segments = trimmed.split("/");
  for (const segment of segments) {
    if (
      !segment ||
      segment === "." ||
      segment === ".." ||
      segment.toLowerCase() === ".git" ||
      (process.platform === "win32" && isWindowsAlias(segment))
    ) {
      throw buildError("invalid-path");
    }
  }
  return segments;
}

/**
 * Resolve relPath under repoPath and verify the real target (or nearest
 * existing ancestor for writes) stays inside the repo's realpath.
 * Options: { allowRoot?, mustExist?, forWrite? }. Throws coded errors.
 */
function resolveSafePath(repoPath, relPath, opts = {}) {
  const options = opts && typeof opts === "object" ? opts : {};
  const allowRoot = Boolean(options.allowRoot);
  const mustExist = Boolean(options.mustExist);
  const forWrite = Boolean(options.forWrite);
  const repoReal = realRepoRoot(repoPath);
  const segments = normalizeRelPath(relPath, allowRoot);
  const hooks = forWrite ? hooksFolder(repoReal) : null;
  const assertAllowed = (target) => {
    assertAllowedPath(repoReal, target, forWrite);
    if (forWrite && isHookFile(repoReal, target, hooks)) {
      throw buildError("hook-file");
    }
  };
  const candidate =
    segments.length > 0 ? path.resolve(repoReal, ...segments) : repoReal;
  if (!isInside(repoReal, candidate)) throw buildError("path-escape");
  assertAllowed(candidate);

  if (mustExist) {
    let real;
    try {
      real = fs.realpathSync(candidate);
    } catch {
      throw buildError("not-found");
    }
    if (!isInside(repoReal, real)) throw buildError("path-escape");
    assertNotGitPath(repoReal, real);
    assertAllowed(real);
    return real;
  }

  let targetStat = null;
  try {
    targetStat = fs.lstatSync(candidate);
  } catch (err) {
    if (!err || err.code !== "ENOENT") throw buildError("invalid-path");
  }
  if (targetStat) {
    let realTarget = null;
    try {
      realTarget = fs.realpathSync(candidate);
    } catch {
      if (targetStat.isSymbolicLink()) throw buildError("path-escape");
    }
    if (realTarget !== null) {
      if (!isInside(repoReal, realTarget)) throw buildError("path-escape");
      assertNotGitPath(repoReal, realTarget);
      assertAllowed(realTarget);
    }
    if (targetStat.isSymbolicLink()) {
      if (realTarget === null) throw buildError("path-escape");
      if (forWrite) {
        let realStat;
        try {
          realStat = fs.statSync(realTarget);
        } catch {
          throw buildError("not-found");
        }
        if (realStat.isDirectory()) throw buildError("is-directory");
        if (!realStat.isFile()) throw buildError("not-file");
      }
    } else if (forWrite) {
      if (targetStat.isDirectory()) throw buildError("is-directory");
      if (!targetStat.isFile()) throw buildError("not-file");
    }
  }

  if (forWrite) {
    let dir = path.dirname(candidate);
    if (!isInside(repoReal, dir)) throw buildError("path-escape");
    for (;;) {
      let dirStat = null;
      try {
        dirStat = fs.lstatSync(dir);
      } catch (err) {
        if (!err || err.code !== "ENOENT") throw buildError("invalid-path");
      }
      if (dirStat) {
        let realDir;
        try {
          realDir = fs.realpathSync(dir);
        } catch {
          throw buildError("path-escape");
        }
        if (!isInside(repoReal, realDir)) throw buildError("path-escape");
        assertNotGitPath(repoReal, realDir);
        // Where the file really lands, also when a link leads there.
        const landing = path.join(realDir, path.relative(dir, candidate));
        assertAllowed(landing);
        let realDirStat;
        try {
          realDirStat = fs.statSync(realDir);
        } catch {
          throw buildError("invalid-path");
        }
        if (!realDirStat.isDirectory()) throw buildError("not-directory");
        break;
      }
      const parent = path.dirname(dir);
      if (parent === dir) throw buildError("path-escape");
      dir = parent;
    }
  }
  return candidate;
}

/** List immediate children of relPath (skips .git, node_modules, symlinks). */
function listFiles(repoPath, relPath = "") {
  try {
    const rel = relPath === undefined || relPath === null ? "" : relPath;
    const dir = resolveSafePath(repoPath, rel, {
      allowRoot: true,
      mustExist: true,
    });
    let stat;
    try {
      stat = fs.statSync(dir);
    } catch {
      throw buildError("not-found");
    }
    if (!stat.isDirectory()) throw buildError("not-directory");
    const baseRel = normalizeRelPath(rel, true).join("/");
    let dirents;
    try {
      dirents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      throw buildError("list-failed");
    }
    const sorted = dirents.slice().sort((a, b) => {
      const an = String(a.name);
      const bn = String(b.name);
      return an < bn ? -1 : an > bn ? 1 : 0;
    });
    const entries = [];
    let truncated = false;
    for (const d of sorted) {
      const name = String(d.name);
      if (!name) continue;
      if (name.toLowerCase() === ".git" || name === "node_modules") continue;
      if (d.isSymbolicLink()) continue;
      let type;
      if (d.isDirectory()) type = "dir";
      else if (d.isFile()) type = "file";
      else continue;
      if (entries.length >= MAX_LIST_ENTRIES) {
        truncated = true;
        break;
      }
      entries.push({
        path: baseRel ? `${baseRel}/${name}` : name,
        type,
      });
    }
    return { ok: true, path: baseRel, entries, truncated };
  } catch (err) {
    return failure(err);
  }
}

/** Read a text file (capped prefix; rejects binaries and directories). */
function readFile(repoPath, relPath) {
  try {
    const abs = resolveSafePath(repoPath, relPath, { mustExist: true });
    const rel = normalizeRelPath(relPath, false).join("/");
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      throw buildError("read-failed");
    }
    if (stat.isDirectory()) throw buildError("is-directory");
    if (!stat.isFile()) throw buildError("not-file");
    const bytes = stat.size;
    const toRead = Math.min(bytes, MAX_READ_BYTES);
    let fd;
    try {
      fd = fs.openSync(abs, "r");
    } catch {
      throw buildError("read-failed");
    }
    try {
      const buf = Buffer.alloc(toRead);
      let read = 0;
      if (toRead > 0) {
        read = fs.readSync(fd, buf, 0, toRead, 0);
      }
      const slice = buf.subarray(0, read);
      if (slice.includes(0)) throw buildError("binary");
      const text = slice.toString("utf8");
      return {
        ok: true,
        path: rel,
        text,
        bytes,
        truncated: bytes > MAX_READ_BYTES,
      };
    } catch (err) {
      if (err && err.code) throw err;
      throw buildError("read-failed");
    } finally {
      try {
        fs.closeSync(fd);
      } catch {
        // best effort
      }
    }
  } catch (err) {
    return failure(err);
  }
}

/** Atomically write a text file inside the repo (bounded size). */
function writeFile(repoPath, relPath, text) {
  try {
    if (typeof text !== "string") throw buildError("invalid-text");
    const bytes = Buffer.byteLength(text, "utf8");
    if (bytes > MAX_WRITE_BYTES) throw buildError("too-large");
    const abs = resolveSafePath(repoPath, relPath, { forWrite: true });
    const rel = normalizeRelPath(relPath, false).join("/");
    const dir = path.dirname(abs);
    try {
      let dirOk = false;
      try {
        dirOk = fs.statSync(dir).isDirectory();
      } catch {
        dirOk = false;
      }
      if (!dirOk) fs.mkdirSync(dir, { recursive: true });
    } catch {
      throw buildError("write-failed");
    }
    const tmp = path.join(
      dir,
      `.crew-tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`,
    );
    try {
      fs.writeFileSync(tmp, text, { encoding: "utf8", flag: "wx", mode: 0o644 });
      fs.renameSync(tmp, abs);
    } catch {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // best effort
      }
      throw buildError("write-failed");
    }
    return { ok: true, path: rel, bytes };
  } catch (err) {
    return failure(err);
  }
}

function validateBuildArgv(argvRaw) {
  if (
    !Array.isArray(argvRaw) ||
    argvRaw.length === 0 ||
    argvRaw.length > MAX_ARGV_ARGS
  ) {
    throw buildError("invalid-argv");
  }
  const out = [];
  for (const arg of argvRaw) {
    if (
      typeof arg !== "string" ||
      arg.length === 0 ||
      arg.length > MAX_ARGV_LENGTH ||
      /[\0\r\n]/.test(arg)
    ) {
      throw buildError("invalid-argv");
    }
    out.push(arg);
  }
  if (!out[0].trim()) throw buildError("invalid-argv");
  return out;
}

function buildTimeout(timeoutMsRaw) {
  if (!Number.isFinite(timeoutMsRaw) || timeoutMsRaw <= 0) {
    return BUILD_DEFAULT_TIMEOUT_MS;
  }
  return Math.max(
    BUILD_MIN_TIMEOUT_MS,
    Math.min(BUILD_MAX_TIMEOUT_MS, Math.floor(timeoutMsRaw)),
  );
}

/* eslint-disable no-control-regex */
const ANSI_RE =
  /(?:\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)|\u001B\[[0-?]*[ -/]*[@-~]|\u001B[@-Z\\-_])/g;

function stripAnsi(text) {
  return String(text)
    .replace(ANSI_RE, "")
    .replace(/\u0000/g, "");
}
/* eslint-enable no-control-regex */

/** Run a build argv in the repo (no shell, bounded output/timeout). */
function runBuild(repoPath, argvRaw, opts = {}) {
  let cwd;
  let argv;
  try {
    argv = validateBuildArgv(argvRaw);
    cwd = resolveSafePath(repoPath, "", {
      allowRoot: true,
      mustExist: true,
    });
  } catch (err) {
    return failure(err);
  }
  const timeoutMs = buildTimeout(opts && opts.timeoutMs);
  const started = Date.now();
  return new Promise((resolve) => {
    const child = execFile(
      argv[0],
      argv.slice(1),
      {
        cwd,
        shell: false,
        timeout: timeoutMs,
        maxBuffer: BUILD_MAX_BUFFER,
        env: { ...envWithoutSecrets(), CI: "1" },
        windowsHide: true,
      },
      (error, stdoutRaw, stderrRaw) => {
        const durationMs = Date.now() - started;
        let exitCode = 0;
        let timedOut = false;
        let overflow = false;
        if (error) {
          if (
            error.killed &&
            (error.signal === "SIGTERM" || error.signal === "SIGKILL")
          ) {
            timedOut = true;
            exitCode = null;
          } else if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
            overflow = true;
            exitCode = null;
          } else if (typeof error.code === "number") {
            exitCode = error.code;
          } else if (typeof error.code === "string" && error.code) {
            const code =
              error.code === "EACCES" || error.code === "EPERM"
                ? "not-allowed"
                : "spawn-failed";
            resolve(failCode(code));
            return;
          } else {
            resolve(failCode("spawn-failed"));
            return;
          }
        }
        const stdout = String(stdoutRaw || "");
        const stderr = String(stderrRaw || "");
        const combined =
          stdout && stderr ? `${stdout}\n${stderr}` : stdout || stderr;
        const clean = stripAnsi(combined);
        const truncated =
          overflow ||
          combined.length > BUILD_OUTPUT_TAIL ||
          clean.length > BUILD_OUTPUT_TAIL;
        const output =
          clean.length > BUILD_OUTPUT_TAIL
            ? clean.slice(clean.length - BUILD_OUTPUT_TAIL)
            : clean;
        resolve({
          ok: true,
          passed: exitCode === 0,
          exitCode,
          timedOut,
          durationMs,
          output,
          truncated,
        });
      },
    );
    killIfStuck(child, timeoutMs);
  });
}

/** Resolve a relative, existing build output folder inside the repo. */
function resolveOutputDir(repoPath, outputDir) {
  try {
    if (typeof outputDir !== "string" || outputDir.length === 0) {
      throw buildError("invalid-output-dir");
    }
    let dir;
    try {
      dir = resolveSafePath(repoPath, outputDir, { mustExist: true });
    } catch (err) {
      const code = typeof err?.code === "string" ? err.code : "";
      if (code === "not-found") throw buildError("output-not-found");
      throw buildError("invalid-output-dir");
    }
    let stat;
    try {
      stat = fs.statSync(dir);
    } catch {
      throw buildError("output-not-found");
    }
    if (!stat.isDirectory()) throw buildError("output-not-dir");
    return { ok: true, dir };
  } catch (err) {
    return failure(err);
  }
}

module.exports = {
  MAX_READ_BYTES,
  MAX_WRITE_BYTES,
  MAX_LIST_ENTRIES,
  resolveSafePath,
  listFiles,
  readFile,
  writeFile,
  runBuild,
  resolveOutputDir,
  messageForCode,
};
