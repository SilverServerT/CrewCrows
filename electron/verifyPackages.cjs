/**
 * Gives a scratch verify worktree its own copy of the owner's installed npm
 * packages. A copy, not a link: the command may change its packages freely
 * without touching the owner's. Nothing is ever installed here.
 */
const fs = require("node:fs");
const path = require("node:path");

const PACKAGES_DIR = "node_modules";
const MANIFEST = "package.json";
const MAX_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_FILES = 300_000;
const MAX_MANIFEST_BYTES = 64 * 1024 * 1024;
const COPY_WORKERS = 16;
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "overrides",
  "resolutions",
  "workspaces",
];

const NOTES = {
  missing:
    "CrewCrows: this repo has no node_modules folder on this device, so verify ran without installed packages. Install them, then verify again.",
  different:
    "CrewCrows: this commit has different dependencies than the working tree, so verify ran without installed packages. Check out this commit, install its packages, then verify again.",
  "too-large":
    "CrewCrows: node_modules is too large to copy to the temp folder, so verify ran without installed packages.",
  failed:
    "CrewCrows: node_modules couldn't be copied, so verify ran without installed packages.",
};

/** Line for the verify output when packages were left out, else "". */
function noteFor(reason) {
  return NOTES[reason] || "";
}

/** Contents of a regular file, or null. Links are not followed. */
async function readRegular(file) {
  try {
    const stat = await fs.promises.lstat(file);
    if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) return null;
    return await fs.promises.readFile(file);
  } catch {
    return null;
  }
}

/** The parts of a package.json that decide what gets installed. */
function dependencyKey(buf) {
  if (!buf) return "";
  try {
    const parsed = JSON.parse(buf.toString("utf8"));
    const wanted = DEPENDENCY_FIELDS.filter((field) => {
      const value = parsed?.[field];
      return value && typeof value === "object" && Object.keys(value).length > 0;
    }).map((field) => [field, parsed[field]]);
    return wanted.length > 0 ? JSON.stringify(wanted) : "";
  } catch {
    return "unreadable";
  }
}

async function compareDependencies(repoPath, scratchPath, tracked) {
  let declared = false;
  for (const rel of tracked) {
    const [mine, theirs] = await Promise.all([
      readRegular(path.join(repoPath, rel)),
      readRegular(path.join(scratchPath, rel)),
    ]);
    if (path.basename(rel) === MANIFEST) {
      const key = dependencyKey(theirs);
      if (key !== dependencyKey(mine)) return { same: false, declared: true };
      if (key) declared = true;
    } else if (!mine || !theirs || !mine.equals(theirs)) {
      return { same: false, declared: true };
    }
  }
  return { same: true, declared };
}

function isInside(root, target) {
  return target === root || target.startsWith(root + path.sep);
}

/** Recreates a link inside the scratch tree; links that leave the repo are dropped. */
async function copyLink(from, to, repoPath, scratchPath) {
  const target = path.resolve(
    path.dirname(from),
    await fs.promises.readlink(from),
  );
  if (!isInside(repoPath, target)) return;
  const moved = path.join(scratchPath, path.relative(repoPath, target));
  const isDir = await fs.promises.stat(from).then(
    (stat) => stat.isDirectory(),
    () => false,
  );
  await fs.promises.symlink(
    path.relative(path.dirname(to), moved),
    to,
    isDir ? "junction" : "file",
  );
}

/** Copies one real directory tree. `budget` is shared and shrinks as it goes. */
async function copyTree(source, dest, { repoPath, scratchPath, budget }) {
  await fs.promises.mkdir(dest);
  const queue = [];
  const list = async (dir) => {
    const entries = await fs.promises.readdir(path.join(source, dir), {
      withFileTypes: true,
    });
    for (const entry of entries) {
      // Tool caches can be huge and hold absolute paths to the owner's repo.
      if (!dir && entry.name === ".cache") continue;
      queue.push({ rel: path.join(dir, entry.name), entry });
    }
  };
  const copyEntry = async ({ rel, entry }) => {
    const from = path.join(source, rel);
    const to = path.join(dest, rel);
    budget.files -= 1;
    if (entry.isFile()) {
      const { size } = await fs.promises.lstat(from);
      budget.bytes -= size;
    }
    if (budget.files < 0 || budget.bytes < 0) {
      throw Object.assign(new Error("too-large"), { code: "too-large" });
    }
    if (entry.isDirectory()) {
      await fs.promises.mkdir(to);
      await list(rel);
    } else if (entry.isSymbolicLink()) {
      await copyLink(from, to, repoPath, scratchPath);
    } else if (entry.isFile()) {
      await fs.promises.copyFile(
        from,
        to,
        fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE,
      );
    }
  };
  await list("");
  while (queue.length > 0) {
    // Settle the whole batch: nothing may still be writing during cleanup.
    const results = await Promise.allSettled(
      queue.splice(-COPY_WORKERS).map(copyEntry),
    );
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  }
}

/** At most half the free space: the temp folder is often in memory. */
async function defaultLimits(scratchPath) {
  const { bavail, bsize } = await fs.promises.statfs(scratchPath);
  return {
    maxBytes: Math.min(MAX_BYTES, Math.floor((bavail * bsize) / 2)),
    maxFiles: MAX_FILES,
  };
}

const isRealDir = (dir) =>
  fs.promises.lstat(dir).then(
    (stat) => stat.isDirectory(),
    () => false,
  );
const exists = (file) =>
  fs.promises.lstat(file).then(
    () => true,
    () => false,
  );

/**
 * Copies node_modules next to every tracked package.json, but only when the
 * commit wants the same dependencies as the working tree. `tracked` lists the
 * commit's package.json and lock files. Never throws; `reason` says why
 * packages a project needs were left out, and is "" when nothing is wrong.
 */
async function copyInstalledPackages({ repoPath, scratchPath, tracked, limits }) {
  const created = [];
  try {
    const [repoReal, scratchReal] = await Promise.all([
      fs.promises.realpath(repoPath),
      fs.promises.realpath(scratchPath),
    ]);
    const { same, declared } = await compareDependencies(
      repoReal,
      scratchReal,
      tracked,
    );
    if (!same) return { copied: 0, reason: "different" };
    const { maxBytes, maxFiles } = limits ?? (await defaultLimits(scratchReal));
    const budget = { bytes: maxBytes, files: maxFiles };
    const dirs = tracked
      .filter((rel) => path.basename(rel) === MANIFEST)
      .map((rel) => path.dirname(rel));
    for (const dir of dirs) {
      const from = path.join(repoReal, dir);
      const source = path.join(from, PACKAGES_DIR);
      const dest = path.join(scratchReal, dir, PACKAGES_DIR);
      // Skip folders only the commit has, and folders reached through a link,
      // which may lie outside the repo.
      const real = await fs.promises.realpath(from).catch(() => null);
      if (real !== from) continue;
      if (!(await isRealDir(source)) || (await exists(dest))) continue;
      created.push(dest);
      await copyTree(source, dest, {
        repoPath: repoReal,
        scratchPath: scratchReal,
        budget,
      });
    }
    return {
      copied: created.length,
      reason: declared && created.length === 0 ? "missing" : "",
    };
  } catch (err) {
    for (const dest of created) {
      await fs.promises
        .rm(dest, { recursive: true, force: true })
        .catch(() => {});
    }
    return {
      copied: 0,
      reason: err?.code === "too-large" ? "too-large" : "failed",
    };
  }
}

module.exports = { copyInstalledPackages, noteFor };
