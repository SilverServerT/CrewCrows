// "New project": a folder inside the owner's base folder with git started in
// it. The renderer supplies a project name only. The base folder comes from
// the native folder window, stays main-side and is checked at every use.

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const NAME_MAX_LENGTH = 64;
const GIT_TIMEOUT_MS = 15_000;
const SETTING_FILE = "newproject.json";
const RESERVED_RE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const GITIGNORE = [
  ".env*",
  "*.pem",
  "*.key",
  "node_modules",
  "dist",
  "build",
  "logs",
  "*.log",
  "",
].join("\n");
// Nothing of the system's may run or prompt while the project is made.
const SAFE_CONFIG = [
  "core.hooksPath=/dev/null",
  "core.attributesFile=/dev/null",
  "core.fsmonitor=false",
  "commit.gpgsign=false",
].flatMap((entry) => ["-c", entry]);
// Inherited, these would point git at another repo or bring in templates.
const DROPPED_ENV = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_NAMESPACE",
  "GIT_TEMPLATE_DIR",
];
const NEUTRAL_IDENTITY = { "user.name": "Crew", "user.email": "crew@localhost" };

const MESSAGES = {
  "invalid-name": `Give the project a name of 1 to ${NAME_MAX_LENGTH} characters, without slashes.`,
  "unusable-name":
    "That name can't be used for a folder. Use some letters or numbers.",
  "reserved-name": "Windows keeps that name for itself. Choose another one.",
  "no-base": "Choose a base folder first.",
  "base-missing": "The base folder isn't there any more. Choose it again.",
  "base-changed":
    "The base folder now leads somewhere else. Choose it again.",
  "base-root": "The top of a drive can't be the base folder. Choose a folder inside it.",
  "base-home":
    "Your home folder can't be the base folder. Make a projects folder in it first, then choose that.",
  "base-app-data":
    "That folder holds Crew's own data. Choose another one.",
  "base-in-repo":
    "That folder is inside a git project. Choose a folder that isn't.",
  exists:
    "A folder or file with that name already exists there. Choose another name.",
  busy: "A project is already being created.",
  "invalid-room": "Unknown room for a new project.",
  "already-bound":
    "This room already has a repo. Unbind it first to make a new project.",
  "link-failed": "Couldn't link the new folder to this room. Nothing was kept.",
  "git-missing": "git was not found on this device. Install git, then try again.",
  timeout: "git took too long to answer.",
  "create-failed": "Couldn't create the project in the base folder.",
};

function failure(code) {
  const known = MESSAGES[code] ? code : "create-failed";
  return { ok: false, code: known, error: MESSAGES[known] };
}

/** A project name as one safe folder name, or why there is none. */
function folderNameFor(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > NAME_MAX_LENGTH || /[\p{Cc}/\\]/u.test(name)) {
    return failure("invalid-name");
  }
  const folder = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^[.-]+/, "")
    .slice(0, NAME_MAX_LENGTH)
    .replace(/[.-]+$/, "");
  if (!folder) return failure("unusable-name");
  if (RESERVED_RE.test(folder.split(".")[0])) return failure("reserved-name");
  return { ok: true, folder };
}

const isSameOrInside = (child, parent) => {
  const rel = path.relative(parent, child);
  return (
    rel === "" ||
    (rel !== ".." &&
      !rel.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(rel))
  );
};

const realOr = (folder) =>
  fs.promises.realpath(folder).catch(() => path.resolve(folder));

async function isInRepo(folder) {
  for (let dir = folder; ; dir = path.dirname(dir)) {
    const found = await fs.promises.lstat(path.join(dir, ".git")).then(
      () => true,
      (err) => err.code !== "ENOENT",
    );
    if (found) return true;
    if (path.dirname(dir) === dir) return false;
  }
}

function gitFailure(error) {
  const err = new Error("git failed");
  if (error.code === "ENOENT") err.code = "git-missing";
  else if (error.killed) err.code = "timeout";
  else err.code = "create-failed";
  err.exitCode = error.code;
  return err;
}

function git(cwd, args) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  for (const key of DROPPED_ENV) delete env[key];
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      [...SAFE_CONFIG, ...args],
      {
        cwd,
        env,
        shell: false,
        timeout: GIT_TIMEOUT_MS,
        killSignal: "SIGKILL",
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) reject(gitFailure(error));
        else resolve(stdout.trim());
      },
    );
  });
}

/** `-c` pairs for whatever part of the identity the owner has not set. */
async function identityArgs(cwd) {
  const args = [];
  for (const [key, neutral] of Object.entries(NEUTRAL_IDENTITY)) {
    const own = await git(cwd, ["config", "--get", key]).catch((err) => {
      if (err.exitCode === 1) return "";
      throw err;
    });
    if (!own) args.push("-c", `${key}=${neutral}`);
  }
  return args;
}

/** Writes a new file, noting it as made here unless it was already there. */
async function writeNew(folder, name, text, made) {
  try {
    await fs.promises.writeFile(path.join(folder, name), text, { flag: "wx" });
    made.add(name);
  } catch (err) {
    if (err.code !== "EEXIST") made.add(name);
    throw err;
  }
}

/** Removes the new folder, but only if all in it was made by this run. */
async function removeOwn(target, made) {
  try {
    if (!(await fs.promises.lstat(target)).isDirectory()) return;
    const entries = await fs.promises.readdir(target);
    if (entries.some((entry) => !made.has(entry))) return;
    for (const entry of entries) {
      await fs.promises.rm(path.join(target, entry), {
        recursive: true,
        force: true,
      });
    }
    await fs.promises.rmdir(target);
  } catch {
    console.error("[project:new] cleanup-failed");
  }
}

async function fillProject(target, name, made) {
  made.add(".git");
  await git(target, ["init", "--quiet", "--template=", "-b", "main"]);
  await writeNew(target, "README.md", `# ${name}\n`, made);
  await writeNew(target, ".gitignore", GITIGNORE, made);
  // Forced: a global ignore rule must not leave these two out.
  await git(target, ["add", "--force", "--", "README.md", ".gitignore"]);
  await git(target, [
    ...(await identityArgs(target)),
    "commit",
    "--quiet",
    "--no-verify",
    "--no-gpg-sign",
    "-m",
    "Initial commit",
  ]);
}

function createNewProjects({ userDataDir, homeDir, pickDirectory, introspect }) {
  const settingPath = () => path.join(userDataDir(), SETTING_FILE);
  let creating = false;

  const storedBase = () => {
    try {
      const { base } = JSON.parse(fs.readFileSync(settingPath(), "utf8"));
      return typeof base === "string" && path.isAbsolute(base) ? base : null;
    } catch {
      return null;
    }
  };

  const saveBase = (base) => {
    fs.mkdirSync(userDataDir(), { recursive: true });
    const tmp = `${settingPath()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ base }), { mode: 0o600 });
    fs.renameSync(tmp, settingPath());
  };

  /** Resolves a folder to its real path and applies every refusal. */
  const checkBase = async (folder) => {
    let real;
    try {
      real = await fs.promises.realpath(folder);
      if (!(await fs.promises.stat(real)).isDirectory()) {
        return failure("base-missing");
      }
    } catch {
      return failure("base-missing");
    }
    if (path.parse(real).root === real) return failure("base-root");
    if (path.relative(await realOr(homeDir()), real) === "") {
      return failure("base-home");
    }
    const appData = await realOr(userDataDir());
    if (isSameOrInside(appData, real) || isSameOrInside(real, appData)) {
      return failure("base-app-data");
    }
    if (await isInRepo(real)) return failure("base-in-repo");
    return { ok: true, base: real };
  };

  const currentBase = async () => {
    const stored = storedBase();
    if (!stored) return failure("no-base");
    const checked = await checkBase(stored);
    if (checked.ok && checked.base !== stored) return failure("base-changed");
    return checked;
  };

  /** What the popup shows: folder names only, never a path. */
  const preview = async (name) => {
    const checked = await currentBase();
    const derived = folderNameFor(name);
    const typed = typeof name === "string" && name.trim() !== "";
    return {
      ok: true,
      baseName: checked.ok ? path.basename(checked.base) : null,
      folderName: derived.ok ? derived.folder : null,
      nameError: typed && !derived.ok ? derived.error : null,
      baseError: checked.ok || checked.code === "no-base" ? null : checked.error,
    };
  };

  const chooseBase = async () => {
    const picked = await pickDirectory();
    if (!picked) return { ok: true, cancelled: true };
    const checked = await checkBase(picked);
    if (!checked.ok) return checked;
    try {
      saveBase(checked.base);
    } catch {
      return failure("create-failed");
    }
    return { ok: true };
  };

  /** `link(folder)` binds the finished project; false or a throw undoes it. */
  const make = async (name, link) => {
    const derived = folderNameFor(name);
    if (!derived.ok) return derived;
    const checked = await currentBase();
    if (!checked.ok) return checked;
    const target = path.join(checked.base, derived.folder);
    if (path.dirname(target) !== checked.base) return failure("unusable-name");
    try {
      // Not recursive: anything already there, even a dead link, stays as is.
      await fs.promises.mkdir(target);
    } catch (err) {
      return failure(err.code === "EEXIST" ? "exists" : "create-failed");
    }
    const made = new Set();
    try {
      await fillProject(target, name.trim(), made);
      const status = await introspect(target);
      if (!link(target)) throw Object.assign(new Error(), { code: "link-failed" });
      return { ok: true, status };
    } catch (err) {
      await removeOwn(target, made);
      const result = failure(err?.code);
      console.error(`[project:new] ${result.code}`);
      return result;
    }
  };

  const create = async ({ name, link }) => {
    if (creating) return failure("busy");
    creating = true;
    try {
      return await make(name, link);
    } finally {
      creating = false;
    }
  };

  return { preview, chooseBase, create };
}

module.exports = { createNewProjects, folderNameFor, failure };
