// Git introspection for the per-device project bind
// (docs/git-sync-design.md P1), the P2 stacked-topics sync engine, and
// P3 topic-branch switching. Fixed argv via execFile (never a shell),
// `--no-optional-locks` so reads never touch the index, short timeouts,
// capped output. Introspection only READS a repo the user picked in a
// native folder dialog; syncRepo fetches/fast-forwards/rebases that
// bound clone onto its @{upstream}, and switchBranch only switches it
// to an existing local branch (git switch may run the user's
// post-checkout hook — warned in the design doc, never suppressed).
// Neither accepts renderer-supplied commands/paths beyond that dialog
// result (held main-side) and a main-revalidated branch name.

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const GIT_TIMEOUT_MS = 10_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_STATUS_LINES = 1000;
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;
const FETCH_TIMEOUT_MS = 60_000;
const MERGE_TIMEOUT_MS = 30_000;
const REMOTE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SWITCH_TIMEOUT_MS = 30_000;
const MAX_BRANCHES = 200;
const SHORT_HEAD_RE = /^[0-9a-f]{4,64}$/;

// Fixed, user-safe message per sync error code. Raw git stderr (paths,
// credential URLs, filenames) never reaches these strings.
const SYNC_MESSAGES = {
  dirty:
    "Uncommitted changes on this device — commit or stash them outside CrewAiCrows, then retry.",
  detached:
    "This clone is in detached HEAD — switch to a branch outside CrewAiCrows, then retry.",
  "no-upstream":
    "This branch has no upstream to sync from — set one up outside CrewAiCrows, then retry.",
  "in-progress":
    "A merge/rebase is already in progress in this clone — finish or abort it outside CrewAiCrows, then retry.",
  "fetch-failed":
    "Couldn't fetch from this repo's remote — check the connection and credentials outside the app.",
  "merge-failed": "The fast-forward update failed — nothing was overwritten.",
  "rebase-failed": "The stack replay failed and was rolled back — nothing was overwritten.",
  "git-missing": "git was not found on this device.",
  timeout: "git took too long to answer.",
  "not-a-repo": "The bound folder is no longer a repo root — bind it again.",
  "not-root": "The bound folder is no longer the repo root — bind it again.",
  "invalid-branch":
    "That branch isn't one of this repo's local branches — pick one from the list, then retry.",
  "switch-failed":
    "Couldn't switch branches — nothing was overwritten. Check the repo state outside CrewAiCrows, then retry.",
};

function gitError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function runGit(repoPath, args, options = {}) {
  const timeoutMs =
    typeof options === "number"
      ? options
      : options && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
        ? options.timeoutMs
        : GIT_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-C", repoPath, "--no-optional-locks", ...args],
      {
        timeout: timeoutMs,
        maxBuffer: MAX_OUTPUT_BYTES,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        shell: false,
      },
      (error, stdout, stderr) => {
        if (error) {
          if (error.code === "ENOENT") {
            reject(gitError("git-missing", "git was not found on this device."));
          } else if (error.killed && error.signal === "SIGTERM") {
            reject(gitError("timeout", "git took too long to answer."));
          } else {
            const err = gitError(
              "git-failed",
              `git ${args[0]} failed.`,
            );
            err.stderr = String(stderr || "").slice(0, 500);
            reject(err);
          }
          return;
        }
        resolve(String(stdout));
      },
    );
  });
}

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

/**
 * Introspect a picked repo directory (read-only). Resolves to the public
 * status shape shared with the renderer — deliberately WITHOUT the full
 * path (display name only), so presence can never leak a filesystem
 * location. Throws coded errors: not-a-repo / not-root / git-missing /
 * timeout / git-failed.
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
    runGit(repoPath, ["rev-parse", "HEAD"]),
    runGit(repoPath, ["status", "--porcelain=v1", "--untracked-files=normal"]),
  ]);
  const head = headOut.trim();
  if (!/^[0-9a-f]{40,64}$/.test(head)) {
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

/**
 * Pure sync decision (docs/git-sync-design.md §2.3 + P2 stacked topics).
 * Null/non-integer counts are treated as "no upstream" rather than
 * guessed at. Refusal precedence: in-progress > dirty > detached >
 * no-upstream.
 */
function decideSync(input) {
  const {
    trackedDirty = false,
    detached = false,
    hasUpstream = false,
    ahead,
    behind,
    inProgress = false,
  } = input || {};
  if (inProgress) return { action: "refuse", reason: "in-progress" };
  if (trackedDirty) return { action: "refuse", reason: "dirty" };
  if (detached) return { action: "refuse", reason: "detached" };
  const a = Number.isInteger(ahead) && ahead >= 0 ? ahead : null;
  const b = Number.isInteger(behind) && behind >= 0 ? behind : null;
  if (hasUpstream !== true || a === null || b === null) {
    return { action: "refuse", reason: "no-upstream" };
  }
  if (b === 0 && a === 0) return { action: "noop", reason: "up-to-date" };
  if (b === 0 && a > 0) return { action: "noop", reason: "ahead-only" };
  if (a === 0 && b > 0) return { action: "ff" };
  return { action: "rebase" };
}

/** Re-wrap a runner/introspection error without its raw stderr. */
function sanitizeSyncError(err) {
  const code =
    typeof err?.code === "string" && err.code ? err.code : "git-failed";
  const message =
    SYNC_MESSAGES[code] ||
    (code === "git-failed" &&
    typeof err?.message === "string" &&
    err.message
      ? err.message
      : "Sync failed — nothing was overwritten.");
  return gitError(code, message);
}

/** Map a failed sync operation to its fixed code (env failures pass through). */
function syncOpError(err, failCode) {
  if (err?.code === "git-missing" || err?.code === "timeout") {
    return sanitizeSyncError(err);
  }
  return gitError(failCode, SYNC_MESSAGES[failCode]);
}

async function introspectForSync(repoPath) {
  try {
    return await introspect(repoPath);
  } catch (err) {
    throw sanitizeSyncError(err);
  }
}

function refuseSync(reason) {
  return gitError(
    reason,
    SYNC_MESSAGES[reason] || "Sync failed — nothing was overwritten.",
  );
}

/**
 * Fetch + fast-forward/replay the bound clone onto its @{upstream}
 * (docs/git-sync-design.md §2.5 as superseded by the P2 stacked-topics
 * revision: rebase the stack, abort on conflict). Resolves
 * {outcome, status} with a fresh post-op status; refusals and hard
 * failures throw coded errors with fixed user-safe messages — raw git
 * stderr never escapes.
 */
async function syncRepo(repoPath) {
  // Validates the bound path (not-a-repo / not-root / git-missing / timeout).
  await introspectForSync(repoPath);
  if (await detectInProgress(repoPath)) {
    throw refuseSync("in-progress");
  }

  // Remote name comes from the configured upstream only — never a URL.
  let remote;
  try {
    const upstream = (
      await runGit(repoPath, [
        "rev-parse",
        "--abbrev-ref",
        "--symbolic-full-name",
        "@{upstream}",
      ])
    ).trim();
    remote = upstream.split("/")[0];
    if (!REMOTE_RE.test(remote)) throw refuseSync("no-upstream");
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") {
      throw sanitizeSyncError(err);
    }
    throw refuseSync("no-upstream");
  }

  try {
    await runGit(repoPath, ["fetch", "--quiet", "--no-tags", remote], {
      timeoutMs: FETCH_TIMEOUT_MS,
    });
  } catch (err) {
    throw syncOpError(err, "fetch-failed");
  }

  const status = await introspectForSync(repoPath);
  const decision = decideSync({
    trackedDirty: status.trackedDirty,
    detached: status.branch === null,
    hasUpstream: status.ahead !== null && status.behind !== null,
    ahead: status.ahead,
    behind: status.behind,
    inProgress: await detectInProgress(repoPath),
  });

  if (decision.action === "refuse") throw refuseSync(decision.reason);
  if (decision.action === "noop") {
    return {
      outcome: decision.reason === "ahead-only" ? "ahead-only" : "up-to-date",
      status,
    };
  }

  if (decision.action === "ff") {
    try {
      await runGit(
        repoPath,
        ["merge", "--ff-only", "--no-edit", "@{upstream}"],
        { timeoutMs: MERGE_TIMEOUT_MS },
      );
    } catch (err) {
      throw syncOpError(err, "merge-failed");
    }
    return { outcome: "ff", status: await introspectForSync(repoPath) };
  }

  // Stacked topics: replay the local stack onto @{upstream}. A conflict
  // stops the rebase with the worktree paused — abort it (never
  // force-resolve) so the local stack is restored intact.
  let rebaseError = null;
  try {
    await runGit(repoPath, ["rebase", "@{upstream}"], {
      timeoutMs: MERGE_TIMEOUT_MS,
    });
  } catch (err) {
    rebaseError = err;
  }
  if (!rebaseError) {
    return { outcome: "rebased", status: await introspectForSync(repoPath) };
  }
  const wasInProgress = await detectInProgress(repoPath);
  try {
    await runGit(repoPath, ["rebase", "--abort"], {
      timeoutMs: MERGE_TIMEOUT_MS,
    });
  } catch {
    // Best effort: the in-progress probe below decides what surfaces.
  }
  if (await detectInProgress(repoPath)) {
    throw refuseSync("rebase-failed");
  }
  if (
    rebaseError.code === "git-missing" ||
    rebaseError.code === "timeout"
  ) {
    throw sanitizeSyncError(rebaseError);
  }
  if (!wasInProgress) throw refuseSync("rebase-failed");
  return { outcome: "conflict", status: await introspectForSync(repoPath) };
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

/**
 * Switch the bound clone to an existing local branch (P3). Resolves
 * {status} with a fresh introspect() status; refusals and failures
 * throw coded errors with fixed user-safe messages — raw git stderr
 * never escapes. Detached HEAD may switch to a named branch; switching
 * to the current branch is a no-op success. `git switch` may run the
 * user's post-checkout hook by design (design doc §4) — not suppressed.
 */
async function switchBranch(repoPath, branch) {
  if (!isValidBranchArg(branch)) {
    throw gitError("invalid-branch", SYNC_MESSAGES["invalid-branch"]);
  }
  let status;
  try {
    status = await introspect(repoPath);
  } catch (err) {
    throw sanitizeSyncError(err);
  }
  if (status.trackedDirty) {
    throw gitError("dirty", SYNC_MESSAGES.dirty);
  }
  if (await detectInProgress(repoPath)) {
    throw gitError("in-progress", SYNC_MESSAGES["in-progress"]);
  }
  if (branch === status.branch) {
    return { status };
  }
  let branches;
  try {
    branches = await listBranches(repoPath);
  } catch (err) {
    throw sanitizeSyncError(err);
  }
  if (!branches.some((entry) => entry.name === branch)) {
    throw gitError("invalid-branch", SYNC_MESSAGES["invalid-branch"]);
  }
  try {
    await runGit(repoPath, ["switch", "--", branch], {
      timeoutMs: SWITCH_TIMEOUT_MS,
    });
  } catch (err) {
    throw syncOpError(err, "switch-failed");
  }
  try {
    return { status: await introspect(repoPath) };
  } catch (err) {
    throw sanitizeSyncError(err);
  }
}

module.exports = {
  introspect,
  parseAheadBehind,
  parseBranch,
  parseBranchList,
  parsePorcelain,
  detectInProgress,
  decideSync,
  syncRepo,
  listBranches,
  switchBranch,
  BRANCH_RE,
};
