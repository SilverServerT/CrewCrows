// Temporary worktrees outside the owner's clone.

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  MERGE_TIMEOUT_MS,
  LANDING_MESSAGES,
  NO_HOOKS,
  gitError,
  runGitStatus,
  runGit,
} = require("./run.cjs");
const {
  isValidBranchArg,
  validateRepoRootLite,
} = require("./status.cjs");
const {
  resolveCommitRef,
} = require("./remote.cjs");

function validateScratchName(nameRaw) {
  if (typeof nameRaw !== "string" || !nameRaw) {
    throw gitError("invalid-scratch-name", LANDING_MESSAGES["invalid-scratch-name"]);
  }
  if (
    nameRaw.length > 40 ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(nameRaw) ||
    nameRaw.includes("..")
  ) {
    throw gitError("invalid-scratch-name", LANDING_MESSAGES["invalid-scratch-name"]);
  }
  return nameRaw;
}

async function tmpRoots() {
  const roots = new Set();
  roots.add(path.resolve(os.tmpdir()));
  try {
    roots.add(await fs.promises.realpath(os.tmpdir()));
  } catch {
    // Best effort.
  }
  return [...roots];
}

async function isScratchDirPath(dir) {
  if (typeof dir !== "string" || !dir) return false;
  const abs = path.resolve(dir);
  const base = path.basename(abs);
  if (!/^crew-land-[A-Za-z0-9._-]+$/.test(base)) return false;
  const roots = await tmpRoots();
  let real = abs;
  try {
    real = await fs.promises.realpath(abs);
  } catch {
    // Path may already be gone; validate the lexical path.
  }
  const inside = (target) =>
    roots.some((root) => {
      const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
      return target.startsWith(prefix);
    });
  return inside(abs) && inside(real);
}

/**
 * Create a detached scratch worktree under os.tmpdir()/crew-land-* at
 * `ref` (default HEAD). Path is generated main-side only; the name is
 * validated and a random suffix prevents collisions. `checkout: false`
 * leaves the folder empty and runs no hooks: relative commands in the owner's
 * git config (hooks, filters, fsmonitor) resolve inside the worktree, so files
 * from a remote commit could otherwise run.
 */
async function createScratchWorktree(
  repoPath,
  nameRaw,
  ref = "HEAD",
  { checkout = true } = {},
) {
  await validateRepoRootLite(repoPath);
  const name = validateScratchName(nameRaw);
  const refArg = ref === undefined || ref === null || ref === "" ? "HEAD" : ref;
  if (typeof refArg !== "string" || !isValidBranchArg(refArg)) {
    throw gitError("invalid-ref", LANDING_MESSAGES["invalid-ref"]);
  }
  const headSha = await resolveCommitRef(repoPath, refArg);
  const baseDir = path.resolve(os.tmpdir());
  let dir = "";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const suffix = crypto.randomBytes(4).toString("hex");
    const candidate = path.join(baseDir, `crew-land-${name}-${suffix}`);
    try {
      await fs.promises.lstat(candidate);
    } catch {
      dir = candidate;
      break;
    }
  }
  if (!dir) {
    throw gitError("scratch-failed", LANDING_MESSAGES["scratch-failed"]);
  }
  let result;
  try {
    result = await runGitStatus(
      repoPath,
      [
        ...(checkout ? [] : NO_HOOKS),
        "worktree",
        "add",
        ...(checkout ? [] : ["--no-checkout"]),
        "--detach",
        dir,
        headSha,
      ],
      { timeoutMs: MERGE_TIMEOUT_MS },
    );
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("scratch-failed", LANDING_MESSAGES["scratch-failed"]);
  }
  if (result.exitCode !== 0) {
    throw gitError("scratch-failed", LANDING_MESSAGES["scratch-failed"]);
  }
  if (!checkout) {
    // Without an index the next commit would delete every other file.
    try {
      await runGit(dir, [...NO_HOOKS, "read-tree", headSha], {
        timeoutMs: MERGE_TIMEOUT_MS,
      });
    } catch {
      await removeScratchWorktree(repoPath, dir).catch(() => {});
      throw gitError("scratch-failed", LANDING_MESSAGES["scratch-failed"]);
    }
  }
  return { path: dir, head: headSha };
}

/**
 * Remove a scratch worktree created by createScratchWorktree. Refuses
 * any path outside os.tmpdir()/crew-land-*. Best effort prune; always
 * cleans an existing constrained dir even if git's metadata is stale.
 */
async function removeScratchWorktree(repoPath, dir) {
  await validateRepoRootLite(repoPath);
  if (!(await isScratchDirPath(dir))) {
    throw gitError(
      "invalid-scratch-path",
      LANDING_MESSAGES["invalid-scratch-path"],
    );
  }
  let removed = false;
  try {
    const result = await runGitStatus(
      repoPath,
      ["worktree", "remove", "--force", dir],
      { timeoutMs: MERGE_TIMEOUT_MS },
    );
    removed = result.exitCode === 0;
  } catch (err) {
    // After a timeout (large trees) the direct removal below finishes the job.
    if (err?.code === "git-missing") throw err;
  }
  let stillExists = true;
  try {
    await fs.promises.access(dir);
  } catch {
    stillExists = false;
  }
  if (stillExists) {
    try {
      await fs.promises.rm(dir, { recursive: true, force: true });
      removed = true;
    } catch {
      // Reported below via prune/access.
    }
  }
  try {
    await runGit(repoPath, ["worktree", "prune"]);
  } catch {
    // Best effort: removal outcome is checked above.
  }
  try {
    await fs.promises.access(dir);
    stillExists = true;
  } catch {
    stillExists = false;
  }
  if (stillExists) {
    throw gitError(
      "scratch-remove-failed",
      LANDING_MESSAGES["scratch-remove-failed"],
    );
  }
  return { removed };
}

module.exports = {
  createScratchWorktree,
  removeScratchWorktree,
};
