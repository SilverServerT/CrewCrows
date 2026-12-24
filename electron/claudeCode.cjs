"use strict";

/**
 * The "Claude Code" connection: runs the owner's installed `claude` program,
 * with the owner's own login, read-only in one project folder.
 *
 * The renderer passes a connection id, a job id, a prompt and an optional
 * model name, and never a path, command, argument or setting. Crew never
 * reads or keeps the login, and error texts are fixed.
 */

const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const {
  CLAUDE_ARGS,
  DENY_FILES,
  ENV_NAMES,
  ID_PATTERN,
  KILL_GRACE_MS,
  MAX_OUTPUT_BYTES,
  MAX_PROMPT,
  MAX_REMEMBERED_CANCELS,
  MIN_VERSION,
  MODEL_PATTERN,
  PROBE_TIMEOUT_MS,
  RUN_TIMEOUT_MS,
  WINDOWS_ENV_NAMES,
  fail,
} = require("./claudeCodeRules.cjs");

function parseJson(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function realpath(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

function createClaudeCode({
  userDataDir,
  homeDir,
  pickDirectory,
  env = process.env,
  platform = process.platform,
  systemDirs,
  timeoutMs = RUN_TIMEOUT_MS,
  killGraceMs = KILL_GRACE_MS,
}) {
  const windows = platform === "win32";
  const storeFile = path.join(userDataDir, "claudecode.json");
  /** connectionId -> the one run of that connection. */
  const runs = new Map();
  const processes = new Set();
  const cancelledEarly = new Set();
  const goodVersions = new Map();

  /** Whether `child` is `parent` or lies under it. */
  function within(parent, child) {
    const fold = (p) => (platform === "linux" ? p : p.toLowerCase());
    const rel = path.relative(fold(parent), fold(child));
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
  }

  /** Answers go to the room: write the home folder, and so the user name, as ~. */
  function hideHome(text) {
    const homes = new Set([path.resolve(homeDir), realpath(homeDir) ?? path.resolve(homeDir)]);
    return [...homes].reduce((out, home) => {
      const parts = home.split(/[\\/]+/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const pattern = `(?<![\\w.-])${parts.join("[\\\\/]+")}(?![\\w-]|\\.\\w)`;
      return out.replace(new RegExp(pattern, windows ? "gi" : "g"), "~");
    }, text);
  }

  function refusedFolder(dir) {
    const home = realpath(homeDir) ?? path.resolve(homeDir);
    const data = realpath(userDataDir) ?? path.resolve(userDataDir);
    if (dir === path.parse(dir).root) return true;
    // The home folder, Crew's data folder and everything above them.
    if (within(dir, home) || within(dir, data)) return true;
    // All of ~/.config: it holds many logins. One project inside it is fine.
    const config = path.join(home, ".config");
    if (within(dir, realpath(config) ?? config)) return true;
    // Inside Crew's data or a folder of logins and keys.
    const logins = [".claude", ".ssh", ".aws", ".gnupg", ".config/gh"];
    return [data, ...logins.map((name) => path.join(home, name))].some(
      (secret) => within(realpath(secret) ?? secret, dir),
    );
  }

  function loadFolders() {
    try {
      const stored = parseJson(fs.readFileSync(storeFile, "utf8"));
      return new Map(Object.entries(stored?.folders ?? {}));
    } catch {
      return new Map();
    }
  }

  function saveFolders(folders) {
    fs.mkdirSync(userDataDir, { recursive: true });
    const temp = `${storeFile}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ folders: Object.fromEntries(folders) }), { mode: 0o600 });
    fs.renameSync(temp, storeFile);
  }

  /** The stored folder, checked again: it must still be what was picked. */
  function checkedFolder(connectionId) {
    const stored = loadFolders().get(connectionId);
    if (typeof stored !== "string") return fail("no-folder");
    const real = realpath(stored);
    if (real !== stored || !fs.statSync(real).isDirectory()) return fail("folder-gone");
    if (refusedFolder(real)) return fail("folder-refused");
    return { ok: true, dir: real };
  }

  function searchDirs() {
    const usual = systemDirs ?? (windows ? [] : ["/usr/local/bin", "/opt/homebrew/bin"]);
    const own = [".local/bin", ".claude/local", ".npm-global/bin", ".bun/bin"].map(
      (d) => path.join(homeDir, d),
    );
    return [...String(env.PATH ?? "").split(path.delimiter), ...own, ...usual];
  }

  /** `claude` on PATH or in a usual place, never one from the project folder. */
  function findProgram(folder) {
    const name = windows ? "claude.exe" : "claude";
    for (const dir of searchDirs()) {
      if (!path.isAbsolute(dir)) continue;
      const candidate = path.join(dir, name);
      const real = realpath(candidate);
      const realDir = realpath(dir);
      if (!real || !realDir || within(folder, real) || within(folder, realDir)) continue;
      try {
        fs.accessSync(real, fs.constants.X_OK);
        if (fs.statSync(real).isFile()) return candidate;
      } catch {
        // Not runnable; keep looking.
      }
    }
    return null;
  }

  function childEnv(program, folder) {
    const names = windows ? [...ENV_NAMES, ...WINDOWS_ENV_NAMES] : ENV_NAMES;
    const out = {};
    for (const name of names) {
      if (typeof env[name] === "string") out[name] = env[name];
    }
    const dirs = String(out.PATH ?? "")
      .split(path.delimiter)
      .filter((d) => {
        if (!path.isAbsolute(d) || within(folder, d)) return false;
        const real = realpath(d); // a link may lead into the project
        return real !== null && !within(folder, real);
      });
    out.PATH = [...new Set([path.dirname(program), ...dirs])].join(path.delimiter);
    return out;
  }

  /** Signal the program and everything it started. */
  function signalTree(child, signal) {
    if (!child.pid) return;
    if (windows) {
      const taskkill = path.join(env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
      spawnSync(taskkill, ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      return;
    }
    try {
      process.kill(-child.pid, signal); // its own process group
    } catch {
      // Already gone.
    }
  }

  /** Run without a shell. `slot` is how a cancel reaches the process. */
  function execute(program, args, { cwd, folder, input = "", limitMs, slot }) {
    return new Promise((resolve) => {
      let child;
      try {
        child = spawn(program, args, {
          cwd,
          env: childEnv(program, folder),
          shell: false,
          detached: !windows,
          windowsHide: true,
          // stderr is never read: it can hold paths and account details.
          stdio: ["pipe", "pipe", "ignore"],
        });
      } catch {
        resolve({ code: null, stdout: "", stopped: null });
        return;
      }
      const chunks = [];
      let size = 0;
      let stopped = null;
      let killTimer = null;
      let drainTimer = null;
      const stop = (reason, now = false) => {
        stopped ??= reason;
        signalTree(child, now ? "SIGKILL" : "SIGTERM");
        killTimer ??= setTimeout(() => signalTree(child, "SIGKILL"), killGraceMs);
      };
      const entry = { stop };
      processes.add(entry);
      if (slot) slot.stop = stop;
      const limit = setTimeout(() => stop("timeout"), limitMs);
      const done = (code) => {
        clearTimeout(limit);
        clearTimeout(killTimer);
        clearTimeout(drainTimer);
        processes.delete(entry);
        if (slot) slot.stop = null;
        resolve({ code, stdout: Buffer.concat(chunks).toString("utf8"), stopped });
      };
      child.stdout.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_OUTPUT_BYTES) stop("too-large");
        else chunks.push(chunk);
      });
      child.on("error", () => done(null));
      child.on("exit", () => {
        // Nothing it started may outlive it, nor hold its output open.
        if (!windows) signalTree(child, "SIGKILL");
        drainTimer = setTimeout(() => child.stdout.destroy(), killGraceMs);
      });
      child.on("close", done);
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    });
  }

  /** The program, new enough. A good answer is remembered until the file changes. */
  async function usableProgram(folder, slot) {
    const program = findProgram(folder);
    if (!program) return fail("not-found");
    const stat = fs.statSync(program);
    const key = `${realpath(program)}:${stat.mtimeMs}:${stat.size}`;
    let version = goodVersions.get(key);
    if (!version) {
      const res = await execute(program, ["--version"], {
        cwd: userDataDir, folder, limitMs: PROBE_TIMEOUT_MS, slot,
      });
      const found = /^(\d+)\.(\d+)\.(\d+)/.exec(res.stdout.trim());
      if (slot?.cancelled) return fail("cancelled");
      if (res.code !== 0 || !found) return fail("failed");
      const parts = found.slice(1).map(Number);
      const at = parts.findIndex((n, i) => n !== MIN_VERSION[i]);
      if (at >= 0 && parts[at] < MIN_VERSION[at]) return fail("old-version");
      version = parts.join(".");
      goodVersions.set(key, version);
    }
    return { ok: true, program, version };
  }

  async function answer({ connectionId, prompt, model }, slot) {
    const folder = checkedFolder(connectionId);
    if (!folder.ok) return folder;
    const found = await usableProgram(folder.dir, slot);
    if (!found.ok) return found;
    if (slot.cancelled) return fail("cancelled");
    const args = model ? [...CLAUDE_ARGS, "--model", model] : CLAUDE_ARGS;
    const res = await execute(found.program, args, {
      cwd: folder.dir, folder: folder.dir, input: prompt, limitMs: timeoutMs, slot,
    });
    if (slot.cancelled) return fail("cancelled");
    if (res.stopped) return fail(res.stopped);
    const body = parseJson(res.stdout);
    const text = typeof body?.result === "string" ? body.result : "";
    if (res.code === 0 && body?.is_error === false && text.trim()) {
      return { ok: true, text: hideHome(text) };
    }
    if (/not logged in|run \/login/i.test(text)) return fail("not-logged-in");
    if (body?.is_error && /usage limit|limit reached|hit your .*limit/i.test(text)) return fail("limit");
    return fail("failed");
  }

  function validRequest({ connectionId, jobId, prompt, model }) {
    return (
      ID_PATTERN.test(String(connectionId ?? "")) &&
      ID_PATTERN.test(String(jobId ?? "")) &&
      typeof prompt === "string" &&
      prompt.trim() !== "" &&
      prompt.length <= MAX_PROMPT &&
      (model === undefined || model === "" || (typeof model === "string" && MODEL_PATTERN.test(model)))
    );
  }

  async function run(request) {
    if (!request || typeof request !== "object" || !validRequest(request)) return fail("bad-request");
    const { connectionId, jobId } = request;
    if (cancelledEarly.delete(jobId)) return fail("cancelled");
    if (runs.has(connectionId)) return fail("busy");
    const slot = { jobId, cancelled: false, stop: null };
    runs.set(connectionId, slot);
    try {
      return await answer(request, slot);
    } catch {
      return fail("failed");
    } finally {
      runs.delete(connectionId);
    }
  }

  function end(slot) {
    slot.cancelled = true;
    slot.stop?.("cancelled");
  }

  function cancel(jobId) {
    if (typeof jobId !== "string" || !ID_PATTERN.test(jobId)) return;
    const slot = [...runs.values()].find((s) => s.jobId === jobId);
    if (slot) return end(slot);
    // The cancel overtook its run.
    cancelledEarly.add(jobId);
    if (cancelledEarly.size > MAX_REMEMBERED_CANCELS) {
      cancelledEarly.delete(cancelledEarly.values().next().value);
    }
  }

  const cancelAll = () => [...runs.values()].forEach(end);

  /** For app quit: there is no time left for a gentle stop. */
  function killAllNow() {
    for (const slot of runs.values()) slot.cancelled = true;
    for (const entry of processes) entry.stop("cancelled", true);
  }

  function folder(connectionId) {
    if (!ID_PATTERN.test(String(connectionId ?? ""))) return fail("bad-request");
    const stored = loadFolders().get(connectionId);
    return { ok: true, name: typeof stored === "string" ? path.basename(stored) : null };
  }

  async function pickFolder(connectionId) {
    if (!ID_PATTERN.test(String(connectionId ?? ""))) return fail("bad-request");
    const picked = await pickDirectory();
    if (!picked) return folder(connectionId); // dialog closed
    const real = realpath(picked);
    if (!real || !fs.statSync(real).isDirectory()) return fail("folder-gone");
    if (refusedFolder(real)) return fail("folder-refused");
    saveFolders(loadFolders().set(connectionId, real));
    return { ok: true, name: path.basename(real) };
  }

  function forget(connectionId) {
    if (!ID_PATTERN.test(String(connectionId ?? ""))) return;
    const slot = runs.get(connectionId);
    if (slot) end(slot);
    const folders = loadFolders();
    if (folders.delete(connectionId)) saveFolders(folders);
  }

  /** Program, version, login and folder, without asking a question. */
  async function test(connectionId) {
    if (!ID_PATTERN.test(String(connectionId ?? ""))) return fail("bad-request");
    try {
      const chosen = checkedFolder(connectionId);
      if (!chosen.ok) return chosen;
      const found = await usableProgram(chosen.dir);
      if (!found.ok) return found;
      // Outside the project folder, so nothing in it can take part.
      const res = await execute(found.program, ["auth", "status"], {
        cwd: userDataDir, folder: chosen.dir, limitMs: PROBE_TIMEOUT_MS,
      });
      // Only this one flag is looked at; the rest names the account.
      const loggedIn = parseJson(res.stdout)?.loggedIn;
      if (loggedIn === false) return fail("not-logged-in");
      if (loggedIn !== true) return fail("failed");
      return { ok: true, version: found.version, folder: path.basename(chosen.dir) };
    } catch {
      return fail("failed");
    }
  }

  return { pickFolder, folder, forget, test, run, cancel, cancelAll, killAllNow };
}

module.exports = { createClaudeCode, DENY_FILES, MIN_VERSION };
