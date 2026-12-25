// Reading the state of a bound repo. Never changes it.

const fs = require("node:fs");
const path = require("node:path");
const {
  gitError,
  runGitStatus,
  runGit,
  sanitizeSyncError,
} = require("./run.cjs");

const MAX_STATUS_LINES = 1000;
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;
const MAX_BRANCHES = 200;
const SHORT_HEAD_RE = /^[0-9a-f]{4,64}$/;

/**
 * Parse `git status --porcelain=v1` output. `dirty` counts tracked and
 * untracked entries; the untracked tally is capped so a huge untracked
 * tree cannot blow up the result. `trackedDirty` is true when any line
 * is not an untracked entry (porcelain v1 lines are "XY path"; untracked
 * is exactly "??") — sync gates on tracked-only dirtiness.
 */
function parsePorcelain(text) {
  const lines = String(text || "")
    .split("\n")
    .filter((line) => line.length > 0);
  let untracked = 0;
  let trackedDirty = false;
  lines.forEach((line, index) => {
    if (line.startsWith("??")) {
      if (index < MAX_STATUS_LINES) untracked += 1;
    } else {
      trackedDirty = true;
    }
  });
  return {
    dirty: lines.length > 0,
    trackedDirty,
    untracked,
    capped: lines.length > MAX_STATUS_LINES,
  };
}

/** Parse `git rev-list --left-right --count HEAD...@{upstream}`. */
function parseAheadBehind(text) {
  const m = /^(\d+)\t(\d+)\s*$/.exec(String(text || ""));
  if (!m) return null;
  return { ahead: Number(m[1]), behind: Number(m[2]) };
}

/** Validate a branch label from symbolic-ref; anything odd reads detached. */
function parseBranch(text) {
  const branch = String(text || "").trim();
  return BRANCH_RE.test(branch) ? branch : null;
}

/**
 * Parse `git for-each-ref --format=%(refname:short)%09%(objectname:short=12)%09%(HEAD) refs/heads/`
 * output into [{name, head, current}] ("*" in the HEAD field marks the
 * current branch; other branches carry " " there in real git output),
 * capped at MAX_BRANCHES. Malformed lines (wrong field count, non-hex
 * head, HEAD field neither "*" nor blank, or a name failing BRANCH_RE)
 * are skipped — this parser never throws.
 */
function parseBranchList(text) {
  const branches = [];
  const lines = String(text || "").split("\n");
  for (const rawLine of lines) {
    if (branches.length >= MAX_BRANCHES) break;
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length !== 3) continue;
    const [name, head, headField] = parts;
    if (!BRANCH_RE.test(name)) continue;
    if (!SHORT_HEAD_RE.test(head)) continue;
    const marker = headField.trim();
    if (marker !== "*" && marker !== "") continue;
    branches.push({ name, head, current: marker === "*" });
  }
  return branches;
}

/**
 * Stricter branch-argument check for switching (design doc §3.3 family):
 * BRANCH_RE plus no ".." and no trailing "/" or ".". Only ever a gate —
 * switchBranch still requires same-call membership in listBranches.
 */
function isValidBranchArg(branch) {
  return (
    typeof branch === "string" &&
    branch.length >= 1 &&
    branch.length <= 128 &&
    BRANCH_RE.test(branch) &&
    !branch.includes("..") &&
    !branch.endsWith("/") &&
    !branch.endsWith(".")
  );
}

/** Full HEAD sha, or "" when the current branch has no commits yet. */
async function readHead(repoPath) {
  try {
    return await runGit(repoPath, ["rev-parse", "HEAD"]);
  } catch (err) {
    if (err?.code !== "git-failed") throw err;
    const ref = (
      await runGitStatus(repoPath, ["symbolic-ref", "--quiet", "HEAD"])
    ).stdout.trim();
    if (!ref.startsWith("refs/heads/")) throw err;
    const known = await runGit(repoPath, ["for-each-ref", "--count=1", ref]);
    if (known.trim()) throw err;
    return "";
  }
}

/**
 * Introspect a picked repo directory (read-only). Resolves to the public
 * status shape shared with the renderer — deliberately WITHOUT the full
 * path (display name only), so presence can never leak a filesystem
 * location. `head` is "" in a repo without commits. Throws coded errors:
 * not-a-repo / not-root / git-missing / timeout / git-failed.
 */
async function introspect(repoPath) {
  let stat;
  try {
    stat = await fs.promises.stat(repoPath);
  } catch {
    throw gitError("not-a-repo", "That folder could not be read.");
  }
  if (!stat.isDirectory()) {
    throw gitError("not-a-repo", "Pick a folder, not a file.");
  }
  const dotGit = path.join(repoPath, ".git");
  try {
    await fs.promises.access(dotGit);
  } catch {
    throw gitError("not-a-repo", "No .git found there — pick a repo root.");
  }

  const toplevel = (await runGit(repoPath, ["rev-parse", "--show-toplevel"])).trim();
  const [realPicked, realTop] = await Promise.all([
    fs.promises.realpath(repoPath),
    fs.promises.realpath(toplevel).catch(() => null),
  ]);
  if (!realTop || realPicked !== realTop) {
    throw gitError("not-root", "Pick the repo root (the folder containing .git).");
  }

  const [branchOut, headOut, statusOut] = await Promise.all([
    runGit(repoPath, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(
      () => "",
    ),
    readHead(repoPath),
    runGit(repoPath, ["status", "--porcelain=v1", "--untracked-files=normal"]),
  ]);
  const head = headOut.trim();
  if (head && !/^[0-9a-f]{40,64}$/.test(head)) {
    throw gitError("git-failed", "Couldn't read HEAD for that repo.");
  }

  let ahead = null;
  let behind = null;
  try {
    const counts = parseAheadBehind(
      await runGit(repoPath, [
        "rev-list",
        "--left-right",
        "--count",
        "HEAD...@{upstream}",
      ]),
    );
    if (counts) {
      ahead = counts.ahead;
      behind = counts.behind;
    }
  } catch {
    // No upstream configured: ahead/behind simply stay unknown.
  }

  const porcelain = parsePorcelain(statusOut);
  return {
    name: path.basename(repoPath),
    branch: parseBranch(branchOut),
    head: head.slice(0, 12),
    dirty: porcelain.dirty,
    trackedDirty: porcelain.trackedDirty,
    untracked: porcelain.untracked,
    ahead,
    behind,
  };
}

/**
 * True when a merge/cherry-pick/revert/rebase is already under way in
 * this repo. Resolves --git-dir (relative to repoPath) and probes the
 * marker entries inside it. An unresolvable git dir reads as false:
 * syncRepo calls this only after a successful introspect has already
 * proved the repo readable.
 */
async function detectInProgress(repoPath) {
  let gitDir;
  try {
    gitDir = (await runGit(repoPath, ["rev-parse", "--git-dir"])).trim();
  } catch {
    return false;
  }
  if (!gitDir) return false;
  const dir = path.isAbsolute(gitDir)
    ? gitDir
    : path.resolve(repoPath, gitDir);
  const markers = [
    "MERGE_HEAD",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "rebase-merge",
    "rebase-apply",
  ];
  const found = await Promise.all(
    markers.map(async (marker) => {
      try {
        await fs.promises.access(path.join(dir, marker));
        return true;
      } catch {
        return false;
      }
    }),
  );
  return found.some(Boolean);
}

async function introspectForSync(repoPath) {
  try {
    return await introspect(repoPath);
  } catch (err) {
    throw sanitizeSyncError(err);
  }
}

/**
 * Light repo-root validation for branch listing: the same
 * stat/.git/toplevel checks as introspect, without requiring a readable
 * HEAD (an unborn repo simply lists no branches). Coded errors
 * (not-a-repo / not-root / git-missing / timeout) propagate.
 */
async function validateRepoRootLite(repoPath) {
  let stat;
  try {
    stat = await fs.promises.stat(repoPath);
  } catch {
    throw gitError("not-a-repo", "That folder could not be read.");
  }
  if (!stat.isDirectory()) {
    throw gitError("not-a-repo", "Pick a folder, not a file.");
  }
  try {
    await fs.promises.access(path.join(repoPath, ".git"));
  } catch {
    throw gitError("not-a-repo", "No .git found there — pick a repo root.");
  }
  const toplevel = (await runGit(repoPath, ["rev-parse", "--show-toplevel"])).trim();
  const [realPicked, realTop] = await Promise.all([
    fs.promises.realpath(repoPath),
    fs.promises.realpath(toplevel).catch(() => null),
  ]);
  if (!realTop || realPicked !== realTop) {
    throw gitError("not-root", "Pick the repo root (the folder containing .git).");
  }
}

/**
 * List local branches of a bound repo root as [{name, head, current}]
 * (head is the 12-char short object id). Read-only.
 */
async function listBranches(repoPath) {
  await validateRepoRootLite(repoPath);
  const out = await runGit(repoPath, [
    "for-each-ref",
    "--format=%(refname:short)%09%(objectname:short=12)%09%(HEAD)",
    "refs/heads/",
  ]);
  return parseBranchList(out);
}

module.exports = {
  BRANCH_RE,
  MAX_BRANCHES,
  SHORT_HEAD_RE,
  parsePorcelain,
  parseAheadBehind,
  parseBranch,
  parseBranchList,
  isValidBranchArg,
  introspect,
  detectInProgress,
  introspectForSync,
  validateRepoRootLite,
  listBranches,
};
