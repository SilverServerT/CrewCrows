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

const { AsyncLocalStorage } = require("node:async_hooks");
const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { killIfStuck } = require("./killIfStuck.cjs");

const GIT_TIMEOUT_MS = 10_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_STATUS_LINES = 1000;
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;
const FETCH_TIMEOUT_MS = 60_000;
const MERGE_TIMEOUT_MS = 30_000;
const REMOTE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SWITCH_TIMEOUT_MS = 30_000;
const COMMIT_TIMEOUT_MS = 30_000;
const MAX_COMMIT_MESSAGE_LENGTH = 2000;
const MAX_COMMIT_FILES = 200;
const MAX_RECENT_COMMITS = 20;
const DEFAULT_RECENT_COMMITS = 10;
const MAX_BRANCHES = 200;
const SHORT_HEAD_RE = /^[0-9a-f]{4,64}$/;

// Fixed, user-safe message per sync error code. Raw git stderr (paths,
// credential URLs, filenames) never reaches these strings.
const SYNC_MESSAGES = {
  dirty:
    "Uncommitted changes on this device — commit or stash them outside CrewCrows, then retry.",
  detached:
    "This clone is in detached HEAD — switch to a branch outside CrewCrows, then retry.",
  "no-upstream":
    "This branch has no upstream to sync from — set one up outside CrewCrows, then retry.",
  "in-progress":
    "A merge/rebase is already in progress in this clone — finish or abort it outside CrewCrows, then retry.",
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
    "Couldn't switch branches — nothing was overwritten. Check the repo state outside CrewCrows, then retry.",
};

// Fixed, user-safe message per landing/push/fetch/verify error code.
// Raw git stderr (paths, URLs, hook output) never reaches these strings.
const LANDING_MESSAGES = {
  "invalid-remote": "That remote isn't one of this repo's configured remotes.",
  "invalid-ref": "That git reference isn't valid for this repo.",
  "invalid-commit-paths": "Couldn't commit that file path inside the repo.",
  "ref-not-found": "That branch doesn't exist on the remote.",
  "head-mismatch":
    "The topic moved since it was proposed — re-check the new head and propose again.",
  "land-behind":
    "The trunk moved since this topic was proposed — sync and rebase your topic, re-verify, then land.",
  "land-race":
    "The trunk moved while landing — nothing was forced. Sync your topic and try again.",
  "non-fast-forward":
    "That push would overwrite remote history — Crew never force-pushes. Sync or rebase first.",
  "push-rejected":
    "The remote refused the push — branch protection or a hook? Crew never force-pushes.",
  "trunk-protected":
    "The trunk branch is protected — topics can't push to or delete it directly.",
  "not-merged":
    "That topic branch isn't merged into the trunk yet — nothing was deleted.",
  conflict:
    "This topic conflicts with the current trunk — nothing was landed.",
  "remote-empty":
    "The remote has no branches yet. Push the project's first branch, then try again.",
  "no-default-branch":
    "The remote has no default branch to start from. Set one on the repo host, then try again.",
  "merge-failed":
    "Couldn't bring the branch up to date with the remote — nothing was overwritten.",
  "conflict-check-unavailable":
    "This device's git is too old for a safe conflict check — update git, then retry.",
  "scratch-failed":
    "Couldn't create a scratch worktree to verify safely — nothing was changed.",
  "scratch-remove-failed":
    "Couldn't clean up the scratch worktree — remove it outside the app.",
  "invalid-scratch-path":
    "Refused that scratch worktree path — it must be a Crew temp folder.",
  "invalid-scratch-name": "That scratch worktree name is invalid.",
  "invalid-argv":
    "That verify command is invalid — use an argv list within the size limits.",
  "verify-not-configured":
    "No verify command is configured on this device — nothing was landed.",
  "verify-timeout":
    "Verify timed out — a timeout is not a pass, so nothing was landed.",
  "verify-failed": "Verify failed — nothing was landed.",
  "verify-changed":
    "The verify command changed since it was approved — review it again.",
  "stale-verify":
    "That verify ran on an older head — run verify again on the current topic head.",
  "already-landed": "The trunk already contains this topic head.",
  "lander-busy":
    "Another landing is already running on this device — try again when it finishes.",
  "brain-error": "The review brain errored — nothing was landed.",
  "brain-ambiguous":
    "The review brain gave an unusable answer — nothing was landed.",
  "not-bound": "No local repo bound on this device.",
  dirty:
    "Uncommitted changes on this device — commit or stash them outside CrewCrows, then retry.",
  "fetch-failed":
    "Couldn't fetch from this repo's remote — check the connection and credentials outside the app.",
  "push-failed": "The push failed — nothing was overwritten.",
  timeout: "git took too long to answer.",
  "git-missing": "git was not found on this device.",
  "not-a-repo": "The bound folder is no longer a repo root — bind it again.",
  "not-root": "The bound folder is no longer the repo root — bind it again.",
  "git-failed": "That git action failed — nothing was overwritten.",
  "invalid-commit-message":
    "Write a commit message between 1 and 2000 characters, then try again.",
  "commit-failed":
    "Couldn't commit those changes — check the repo state outside CrewCrows, then retry.",
  detached:
    "This clone is in detached HEAD — switch to a branch, then retry.",
  "no-upstream":
    "This branch has no upstream to sync from — set one up outside CrewCrows, then retry.",
  "in-progress":
    "A merge/rebase is already in progress in this clone — finish or abort it outside CrewCrows, then retry.",
  "invalid-branch": "That branch name isn't valid for this repo.",
  "switch-failed":
    "Couldn't switch branches — nothing was overwritten. Check the repo state outside CrewCrows, then retry.",
};

const PUSH_TIMEOUT_MS = 120_000;
const DIFF_TIMEOUT_MS = 30_000;
const MAX_DIFF_FILES = 100;
const MAX_COMMITS = 50;
const MAX_CONFLICTS = 100;
const MAX_REMOTE_BRANCHES = MAX_BRANCHES;
const PROTECTED_TRUNK_NAMES = new Set(["main", "master"]);
const FULL_SHA_RE = /^[0-9a-f]{40,64}$/;
const REQUESTED_SHA_RE = /^[0-9a-fA-F]{40,64}$/;
const DEPENDENCY_FILES = [
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
];
const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];

/**
 * An agent's git steps run no hooks: hooks can be project files, so an agent
 * could write one and start it without the owner's yes. The owner's own steps
 * (Sync, Switch, landing) do run them.
 */
const agentStep = new AsyncLocalStorage();
const withoutHooks =
  (step) =>
  (...args) =>
    agentStep.run(true, () => step(...args));
const VERIFY_MAX_ARGS = 16;
const VERIFY_MAX_ARG_LENGTH = 256;
const VERIFY_MIN_TIMEOUT_MS = 50;
const VERIFY_DEFAULT_TIMEOUT_MS = 300_000;
const VERIFY_MAX_TIMEOUT_MS = 600_000;
const VERIFY_OUTPUT_TAIL = 4000;
const VERIFY_MAX_BUFFER = 256 * 1024;

function gitError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/** Fixed user-safe message for a git/landing error code. */
function messageForCode(code, fallback) {
  if (typeof code === "string" && LANDING_MESSAGES[code]) {
    return LANDING_MESSAGES[code];
  }
  return fallback || LANDING_MESSAGES["git-failed"];
}

/**
 * Run git and resolve {stdout, stderr, exitCode} for non-zero exits
 * (without raw stderr escaping via Error messages). Environment/tool
 * failures (ENOENT, timeout, buffer overflow) still reject coded.
 */
function runGitStatus(repoPath, args, options = {}) {
  const timeoutMs =
    typeof options === "number"
      ? options
      : options && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
        ? options.timeoutMs
        : GIT_TIMEOUT_MS;
  const hookArgs = agentStep.getStore() ? NO_HOOKS : [];
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-C", repoPath, "--no-optional-locks", ...hookArgs, ...args],
      {
        timeout: timeoutMs,
        maxBuffer: MAX_OUTPUT_BYTES,
        // Error text is matched in English, whatever the owner's language.
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LANGUAGE: "en" },
        shell: false,
      },
      (error, stdout, stderr) => {
        if (error) {
          if (error.code === "ENOENT") {
            reject(gitError("git-missing", "git was not found on this device."));
          } else if (error.killed && error.signal === "SIGTERM") {
            reject(gitError("timeout", "git took too long to answer."));
          } else if (typeof error.code === "number") {
            resolve({
              stdout: String(stdout || ""),
              stderr: String(stderr || ""),
              exitCode: error.code,
            });
          } else {
            const err = gitError("git-failed", `git ${args[0]} failed.`);
            err.stderr = String(stderr || "").slice(0, 500);
            reject(err);
          }
          return;
        }
        resolve({
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
          exitCode: 0,
        });
      },
    );
  });
}

function runGit(repoPath, args, options = {}) {
  return runGitStatus(repoPath, args, options).then((result) => {
    if (result.exitCode !== 0) {
      const err = gitError("git-failed", `git ${args[0]} failed.`);
      err.stderr = result.stderr.slice(0, 500);
      throw err;
    }
    return result.stdout;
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

// --- Landing write-surface (P0 git landing audit L0/L1+) --------------------
// Fixed argv via execFile (never a shell). No force flags, no hard reset,
// no URL arguments, no peer-supplied paths. Every refusal throws a coded
// error with a fixed user-safe message; returned values are plain JSON.

function isProtectedTrunkName(name) {
  return (
    typeof name === "string" &&
    PROTECTED_TRUNK_NAMES.has(name.toLowerCase())
  );
}

function isValidRemoteArg(remote) {
  return (
    typeof remote === "string" &&
    remote.length >= 1 &&
    remote.length <= 64 &&
    REMOTE_RE.test(remote) &&
    !remote.includes("..")
  );
}

function isValidTopicArg(branch) {
  return (
    typeof branch === "string" &&
    isValidBranchArg(branch) &&
    !branch.startsWith("refs/") &&
    branch !== "HEAD"
  );
}

async function ensureRemoteExists(repoPath, remote) {
  if (!isValidRemoteArg(remote)) {
    throw gitError("invalid-remote", LANDING_MESSAGES["invalid-remote"]);
  }
  let out;
  try {
    out = await runGit(repoPath, ["remote"]);
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("git-failed", LANDING_MESSAGES["git-failed"]);
  }
  const remotes = out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!remotes.includes(remote)) {
    throw gitError("invalid-remote", LANDING_MESSAGES["invalid-remote"]);
  }
}

/** Resolve a validated ref expression to a full commit sha. */
async function resolveCommitRef(repoPath, ref) {
  if (typeof ref !== "string" || !isValidBranchArg(ref)) {
    throw gitError("invalid-ref", LANDING_MESSAGES["invalid-ref"]);
  }
  let out;
  try {
    out = await runGit(repoPath, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${ref}^{commit}`,
    ]);
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("invalid-ref", LANDING_MESSAGES["invalid-ref"]);
  }
  const sha = out.trim();
  if (!FULL_SHA_RE.test(sha)) {
    throw gitError("invalid-ref", LANDING_MESSAGES["invalid-ref"]);
  }
  return sha;
}

/** Full sha of the commit `ref` points at now, in a validated repo root. */
async function resolveCommit(repoPath, ref) {
  await validateRepoRootLite(repoPath);
  return resolveCommitRef(repoPath, ref);
}

/** True when `ref` resolves to a commit in this repo. Invalid refs read false. */
async function revParseExists(repoPath, ref) {
  await validateRepoRootLite(repoPath);
  if (typeof ref !== "string" || !isValidBranchArg(ref)) return false;
  try {
    await runGit(repoPath, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${ref}^{commit}`,
    ]);
    return true;
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    return false;
  }
}

/** True when `ancestor` is an ancestor of (or equal to) `descendant`. */
async function isAncestor(repoPath, ancestor, descendant) {
  await validateRepoRootLite(repoPath);
  const a = await resolveCommitRef(repoPath, ancestor);
  const b = await resolveCommitRef(repoPath, descendant);
  let result;
  try {
    result = await runGitStatus(
      repoPath,
      ["merge-base", "--is-ancestor", a, b],
      { timeoutMs: MERGE_TIMEOUT_MS },
    );
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("git-failed", LANDING_MESSAGES["git-failed"]);
  }
  if (result.exitCode === 0) return true;
  if (result.exitCode === 1) return false;
  throw gitError("git-failed", LANDING_MESSAGES["git-failed"]);
}

/** Parse `git ls-remote --heads` output into [{name, sha}] (refs/heads stripped). */
function parseRemoteHeads(text) {
  const branches = [];
  const seen = new Set();
  for (const rawLine of String(text || "").split("\n")) {
    if (branches.length >= MAX_REMOTE_BRANCHES) break;
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line.trim()) continue;
    const parts = line.trim().split(/\s+/);
    if (parts.length < 2) continue;
    const [sha, ref] = parts;
    if (!FULL_SHA_RE.test(sha)) continue;
    if (!ref.startsWith("refs/heads/")) continue;
    const name = ref.slice("refs/heads/".length);
    if (!isValidTopicArg(name)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    branches.push({ name, sha });
  }
  return branches;
}

async function listRemoteBranches(repoPath, remoteRaw = "origin") {
  await validateRepoRootLite(repoPath);
  const remote = remoteRaw === undefined ? "origin" : remoteRaw;
  await ensureRemoteExists(repoPath, remote);
  let result;
  try {
    result = await runGitStatus(
      repoPath,
      ["ls-remote", "--heads", remote],
      { timeoutMs: FETCH_TIMEOUT_MS },
    );
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("fetch-failed", LANDING_MESSAGES["fetch-failed"]);
  }
  if (result.exitCode !== 0) {
    throw gitError("fetch-failed", LANDING_MESSAGES["fetch-failed"]);
  }
  return parseRemoteHeads(result.stdout);
}

async function fetchRefSha(repoPath, remote, branch) {
  const refspec = `refs/heads/${branch}:refs/remotes/${remote}/${branch}`;
  let result;
  try {
    result = await runGitStatus(
      repoPath,
      ["fetch", "--quiet", "--no-tags", remote, refspec],
      { timeoutMs: FETCH_TIMEOUT_MS },
    );
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("fetch-failed", LANDING_MESSAGES["fetch-failed"]);
  }
  if (result.exitCode !== 0) {
    const stderr = result.stderr.toLowerCase();
    if (
      stderr.includes("couldn't find remote ref") ||
      stderr.includes("could not find remote ref") ||
      stderr.includes("no such remote ref")
    ) {
      throw gitError("ref-not-found", LANDING_MESSAGES["ref-not-found"]);
    }
    throw gitError("fetch-failed", LANDING_MESSAGES["fetch-failed"]);
  }
  const remoteRef = `refs/remotes/${remote}/${branch}`;
  const sha = await resolveCommitRef(repoPath, remoteRef);
  return { remote, branch, ref: remoteRef, sha };
}

/** Fetch one remote topic branch into refs/remotes/<remote>/<branch>. */
async function fetchRef(repoPath, remote, branch) {
  await validateRepoRootLite(repoPath);
  if (!isValidTopicArg(branch)) {
    throw gitError("invalid-branch", LANDING_MESSAGES["invalid-branch"] || "That branch name isn't valid for this repo.");
  }
  await ensureRemoteExists(repoPath, remote);
  return fetchRefSha(repoPath, remote, branch);
}

/** Classify a failed `git push` stderr without ever exposing it. */
function classifyPushFailure(stderr, forLand) {
  const text = String(stderr || "").toLowerCase();
  if (
    text.includes("non-fast-forward") ||
    text.includes("fetch first") ||
    text.includes("stale info") ||
    text.includes("updates were rejected")
  ) {
    return forLand ? "land-race" : "non-fast-forward";
  }
  return "push-rejected";
}

/**
 * Push one topic branch (never trunk) to the remote via an explicit
 * refspec with no force flags. Non-fast-forward pushes are rejected by
 * git and mapped to coded errors. Returns {remote, topic, head}.
 */
async function pushTopic(repoPath, remote, topic) {
  await validateRepoRootLite(repoPath);
  if (!isValidTopicArg(topic)) {
    throw gitError("invalid-branch", LANDING_MESSAGES["invalid-branch"] || "That branch name isn't valid for this repo.");
  }
  if (isProtectedTrunkName(topic)) {
    throw gitError("trunk-protected", LANDING_MESSAGES["trunk-protected"]);
  }
  await ensureRemoteExists(repoPath, remote);
  let localSha;
  try {
    localSha = await resolveCommitRef(repoPath, `refs/heads/${topic}`);
  } catch {
    throw gitError("invalid-branch", LANDING_MESSAGES["invalid-branch"] || "That branch name isn't valid for this repo.");
  }
  await runPush(repoPath, [remote, `refs/heads/${topic}:refs/heads/${topic}`]);
  return { remote, topic, head: localSha };
}

async function runPush(repoPath, args) {
  let result;
  try {
    result = await runGitStatus(repoPath, ["push", ...args], {
      timeoutMs: PUSH_TIMEOUT_MS,
    });
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("push-failed", LANDING_MESSAGES["push-failed"]);
  }
  if (result.exitCode !== 0) {
    const code = classifyPushFailure(result.stderr, false);
    throw gitError(code, LANDING_MESSAGES[code]);
  }
}

/**
 * Push one commit to a remote topic branch, whatever is checked out here.
 * Tags and submodules stay home even when git config would send them along.
 */
async function pushCommit(repoPath, remote, sha, topic) {
  await validateRepoRootLite(repoPath);
  if (typeof sha !== "string" || !FULL_SHA_RE.test(sha)) {
    throw gitError("invalid-ref", LANDING_MESSAGES["invalid-ref"]);
  }
  if (!isValidTopicArg(topic)) {
    throw gitError("invalid-branch", LANDING_MESSAGES["invalid-branch"]);
  }
  if (isProtectedTrunkName(topic)) {
    throw gitError("trunk-protected", LANDING_MESSAGES["trunk-protected"]);
  }
  await ensureRemoteExists(repoPath, remote);
  await runPush(repoPath, [
    "--no-follow-tags",
    "--recurse-submodules=no",
    remote,
    `${sha}:refs/heads/${topic}`,
  ]);
}

/** Parse `git diff --numstat --no-renames` output (names + line counts). */
function parseDiffNumstat(text) {
  const files = [];
  let fileCount = 0;
  let computedInsertions = 0;
  let computedDeletions = 0;
  for (const rawLine of String(text || "").split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const [addRaw, delRaw, ...pathParts] = parts;
    const filePath = pathParts.join("\t");
    if (!filePath) continue;
    fileCount += 1;
    const insertions = /^\d+$/.test(addRaw) ? Number(addRaw) : null;
    const deletions = /^\d+$/.test(delRaw) ? Number(delRaw) : null;
    if (insertions !== null) computedInsertions += insertions;
    if (deletions !== null) computedDeletions += deletions;
    if (files.length < MAX_DIFF_FILES) {
      files.push({ path: filePath, insertions, deletions });
    }
  }
  return {
    files,
    fileCount,
    filesCapped: fileCount > files.length,
    insertions: computedInsertions,
    deletions: computedDeletions,
  };
}

function parseShortstat(text) {
  const summary = String(text || "").trim().slice(0, 200);
  const m = /^(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/.exec(
    summary,
  );
  if (!m) return { summary, insertions: null, deletions: null };
  return {
    summary,
    insertions: m[2] !== undefined ? Number(m[2]) : 0,
    deletions: m[3] !== undefined ? Number(m[3]) : 0,
  };
}

/** Diff stat + capped file list between base...head (resolved locally). */
async function diffStat(repoPath, base, head) {
  await validateRepoRootLite(repoPath);
  const baseSha = await resolveCommitRef(repoPath, base);
  const headSha = await resolveCommitRef(repoPath, head);
  const range = `${baseSha}...${headSha}`;
  let numstatOut;
  let shortstatOut;
  try {
    [numstatOut, shortstatOut] = await Promise.all([
      runGit(repoPath, ["diff", "--no-renames", "--numstat", range], {
        timeoutMs: DIFF_TIMEOUT_MS,
      }),
      runGit(repoPath, ["diff", "--no-renames", "--shortstat", range], {
        timeoutMs: DIFF_TIMEOUT_MS,
      }),
    ]);
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("git-failed", LANDING_MESSAGES["git-failed"]);
  }
  const parsed = parseDiffNumstat(numstatOut);
  const short = parseShortstat(shortstatOut);
  return {
    base: baseSha,
    head: headSha,
    files: parsed.files,
    fileCount: parsed.fileCount,
    filesCapped: parsed.filesCapped,
    insertions:
      short.insertions !== null ? short.insertions : parsed.insertions,
    deletions: short.deletions !== null ? short.deletions : parsed.deletions,
    summary:
      short.summary ||
      `${parsed.fileCount} file${parsed.fileCount === 1 ? "" : "s"} changed`,
  };
}

/** Parse `git log --format=%H%x1f%s%x1f%an%x1f%at` output (capped 50). */
function parseCommitLog(text) {
  const commits = [];
  for (const rawLine of String(text || "").split("\n")) {
    if (commits.length >= MAX_COMMITS) break;
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line) continue;
    const parts = line.split("\x1f");
    if (parts.length < 4) continue;
    const [sha, subject, author, tsRaw] = parts;
    if (!FULL_SHA_RE.test(sha)) continue;
    const ts = Number(tsRaw);
    if (!Number.isFinite(ts)) continue;
    commits.push({
      sha,
      subject: subject.slice(0, 200),
      author: author.slice(0, 128),
      ts,
    });
  }
  return commits;
}

/** Commit list for base..head as [{sha, subject, author, ts}] (cap 50). */
async function commitRange(repoPath, base, head) {
  await validateRepoRootLite(repoPath);
  const baseSha = await resolveCommitRef(repoPath, base);
  const headSha = await resolveCommitRef(repoPath, head);
  let out;
  try {
    out = await runGit(
      repoPath,
      [
        "log",
        `--max-count=${MAX_COMMITS}`,
        "--format=%H%x1f%s%x1f%an%x1f%at",
        `${baseSha}..${headSha}`,
      ],
      { timeoutMs: DIFF_TIMEOUT_MS },
    );
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("git-failed", LANDING_MESSAGES["git-failed"]);
  }
  return parseCommitLog(out);
}

/** Parse `git merge-tree --write-tree --name-only -z` output. */
function parseMergeTreeOutput(text, exitCode) {
  const parts = String(text || "")
    .split("\0")
    .map((part) =>
      part.replace(/\r/g, "").replace(/^\n+/, "").replace(/\n+$/, ""),
    )
    .filter((part) => part.length > 0);
  const tree = parts.length > 0 ? parts[0].trim() : "";
  const validTree = FULL_SHA_RE.test(tree) ? tree : "";
  const conflicts = [];
  for (const part of parts.slice(1)) {
    const name = part.replace(/\n+$/, "");
    if (!name) continue;
    if (conflicts.includes(name)) continue;
    if (conflicts.length >= MAX_CONFLICTS) break;
    conflicts.push(name);
  }
  if (exitCode === 0) {
    return { clean: true, conflicts: [], tree: validTree };
  }
  return { clean: false, conflicts, tree: validTree };
}

/**
 * Dry-run merge of topic into trunk with `git merge-tree --write-tree`
 * (git >= 2.38, no worktree/index touched). Resolves
 * {clean, conflicts, tree}; exit 0 clean, exit 1 conflict paths.
 * Older git without --write-tree refuses conflict-check-unavailable
 * (never guesses clean).
 */
async function mergeTreeCheck(repoPath, topic, trunk) {
  await validateRepoRootLite(repoPath);
  if (!isValidTopicArg(topic) || !isValidTopicArg(trunk)) {
    throw gitError("invalid-ref", LANDING_MESSAGES["invalid-ref"]);
  }
  const trunkSha = await resolveCommitRef(repoPath, trunk);
  const topicSha = await resolveCommitRef(repoPath, topic);
  let result;
  try {
    result = await runGitStatus(
      repoPath,
      [
        "merge-tree",
        "--write-tree",
        "--no-messages",
        "--name-only",
        "-z",
        trunkSha,
        topicSha,
      ],
      { timeoutMs: MERGE_TIMEOUT_MS },
    );
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("git-failed", LANDING_MESSAGES["git-failed"]);
  }
  const stderrLower = result.stderr.toLowerCase();
  const unsupported = () =>
    /unknown option|usage: git merge-tree|unknown switch|not a git command/.test(
      stderrLower,
    );
  if (result.exitCode !== 0 && result.exitCode !== 1) {
    if (unsupported()) {
      throw gitError(
        "conflict-check-unavailable",
        LANDING_MESSAGES["conflict-check-unavailable"],
      );
    }
    throw gitError("git-failed", LANDING_MESSAGES["git-failed"]);
  }
  const parsed = parseMergeTreeOutput(result.stdout, result.exitCode);
  if (
    result.exitCode === 1 &&
    !parsed.tree &&
    parsed.conflicts.length === 0 &&
    unsupported()
  ) {
    throw gitError(
      "conflict-check-unavailable",
      LANDING_MESSAGES["conflict-check-unavailable"],
    );
  }
  return parsed;
}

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

function validateVerifyArgv(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw gitError("invalid-argv", LANDING_MESSAGES["invalid-argv"]);
  }
  if (argv.length > VERIFY_MAX_ARGS) {
    throw gitError("invalid-argv", LANDING_MESSAGES["invalid-argv"]);
  }
  const out = [];
  for (const arg of argv) {
    if (
      typeof arg !== "string" ||
      arg.length === 0 ||
      arg.length > VERIFY_MAX_ARG_LENGTH ||
      /[\0\r\n]/.test(arg)
    ) {
      throw gitError("invalid-argv", LANDING_MESSAGES["invalid-argv"]);
    }
    out.push(arg);
  }
  if (!out[0].trim()) {
    throw gitError("invalid-argv", LANDING_MESSAGES["invalid-argv"]);
  }
  return out;
}

function verifyTimeout(timeoutMs) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return VERIFY_DEFAULT_TIMEOUT_MS;
  }
  return Math.max(
    VERIFY_MIN_TIMEOUT_MS,
    Math.min(VERIFY_MAX_TIMEOUT_MS, Math.floor(timeoutMs)),
  );
}

const SENSITIVE_ENV_RE =
  /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|COOKIE|CREDENTIAL|AUTH|SESSION)/i;
function scrubVerifyEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith("GIT_")) continue;
    if (key === "SSH_ASKPASS" || key === "SSH_ASKPASS_REQUIRE") continue;
    if (SENSITIVE_ENV_RE.test(key)) continue;
    env[key] = value;
  }
  env.GIT_TERMINAL_PROMPT = "0";
  return env;
}

/**
 * Run a local verify command in a repo/worktree cwd using execFile argv
 * only (never a shell). Captures a truncated output tail, exit code,
 * duration and timedOut flag. Empty/oversized argv refuses invalid-argv.
 * Timeout is never a pass.
 */
async function runVerify(cwd, argvRaw, timeoutMsRaw = VERIFY_DEFAULT_TIMEOUT_MS) {
  await validateRepoRootLite(cwd);
  const argv = validateVerifyArgv(argvRaw);
  const timeoutMs = verifyTimeout(timeoutMsRaw);
  const started = Date.now();
  const env = scrubVerifyEnv();
  return new Promise((resolve) => {
    const child = execFile(
      argv[0],
      argv.slice(1),
      {
        cwd,
        env,
        timeout: timeoutMs,
        maxBuffer: VERIFY_MAX_BUFFER,
        shell: false,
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
            exitCode = 1;
          } else if (typeof error.code === "number") {
            exitCode = error.code;
          } else {
            exitCode = null;
          }
        }
        const stdout = String(stdoutRaw || "");
        const stderr = String(stderrRaw || "");
        const combined = stdout && stderr
          ? `${stdout}\n${stderr}`
          : stdout || stderr;
        const truncated = overflow || combined.length > VERIFY_OUTPUT_TAIL;
        const output = truncated
          ? combined.slice(combined.length - VERIFY_OUTPUT_TAIL)
          : combined;
        resolve({
          ok: !timedOut && !overflow && exitCode === 0,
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

/**
 * Fast-forward-only landing of a fetched topic onto a remote trunk:
 * fetch topic + trunk explicitly, verify expectedHead (when given),
 * require trunk to be an ancestor of topic, then push the exact topic
 * sha to refs/heads/<trunk> with no force flag and no local checkout.
 * Idempotent when trunk already contains the topic head.
 */
async function landTopic(repoPath, remote, topic, trunk, expectedHead) {
  await validateRepoRootLite(repoPath);
  if (!isValidTopicArg(topic)) {
    throw gitError("invalid-branch", LANDING_MESSAGES["invalid-branch"] || "That branch name isn't valid for this repo.");
  }
  if (!isValidTopicArg(trunk)) {
    throw gitError("invalid-branch", LANDING_MESSAGES["invalid-branch"] || "That branch name isn't valid for this repo.");
  }
  if (topic === trunk || isProtectedTrunkName(topic)) {
    throw gitError("trunk-protected", LANDING_MESSAGES["trunk-protected"]);
  }
  await ensureRemoteExists(repoPath, remote);
  let expected = null;
  if (expectedHead !== undefined && expectedHead !== null && expectedHead !== "") {
    if (typeof expectedHead !== "string" || !REQUESTED_SHA_RE.test(expectedHead.trim())) {
      throw gitError("invalid-ref", LANDING_MESSAGES["invalid-ref"]);
    }
    expected = expectedHead.trim().toLowerCase();
  }
  const topicFetched = await fetchRefSha(repoPath, remote, topic);
  const trunkFetched = await fetchRefSha(repoPath, remote, trunk);
  const topicSha = topicFetched.sha;
  const trunkSha = trunkFetched.sha;
  if (expected !== null && topicSha.toLowerCase() !== expected) {
    throw gitError("head-mismatch", LANDING_MESSAGES["head-mismatch"]);
  }
  if (
    trunkSha === topicSha ||
    (await isAncestor(repoPath, topicSha, trunkSha))
  ) {
    return {
      ok: true,
      alreadyLanded: true,
      trunk,
      landedSha: topicSha,
      previousTrunkSha: trunkSha,
    };
  }
  if (!(await isAncestor(repoPath, trunkSha, topicSha))) {
    throw gitError("land-behind", LANDING_MESSAGES["land-behind"]);
  }
  let result;
  try {
    result = await runGitStatus(
      repoPath,
      ["push", remote, `${topicSha}:refs/heads/${trunk}`],
      { timeoutMs: PUSH_TIMEOUT_MS },
    );
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("push-failed", LANDING_MESSAGES["push-failed"]);
  }
  if (result.exitCode !== 0) {
    // Race net: re-fetch trunk; if a peer landed the same head or a
    // descendant, treat it as already landed (never force-retry).
    try {
      const afterTrunk = await fetchRefSha(repoPath, remote, trunk);
      if (
        afterTrunk.sha === topicSha ||
        (await isAncestor(repoPath, topicSha, afterTrunk.sha))
      ) {
        return {
          ok: true,
          alreadyLanded: true,
          trunk,
          landedSha: topicSha,
          previousTrunkSha: afterTrunk.sha,
        };
      }
    } catch {
      // Fall through to the classified push error.
    }
    const code = classifyPushFailure(result.stderr, true);
    throw gitError(code, LANDING_MESSAGES[code]);
  }
  return {
    ok: true,
    trunk,
    landedSha: topicSha,
    previousTrunkSha: trunkSha,
  };
}

async function detectRemoteTrunk(repoPath, remote) {
  let result;
  try {
    result = await runGitStatus(
      repoPath,
      ["ls-remote", "--symref", remote, "HEAD"],
      { timeoutMs: FETCH_TIMEOUT_MS },
    );
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("fetch-failed", LANDING_MESSAGES["fetch-failed"]);
  }
  if (result.exitCode !== 0) {
    throw gitError("fetch-failed", LANDING_MESSAGES["fetch-failed"]);
  }
  const m = /^ref:\s+refs\/heads\/(\S+)\s+HEAD\b/m.exec(result.stdout);
  if (m && isValidTopicArg(m[1])) return m[1];
  return "main";
}

/**
 * Delete a remote topic branch only when it is already contained in
 * the remote trunk (ancestor check after explicit fetches). Refuses
 * trunk/protected names and unmerged topics. Never bundled with land.
 */
async function deleteRemoteBranch(repoPath, remote, topic, trunkRaw) {
  await validateRepoRootLite(repoPath);
  if (!isValidTopicArg(topic)) {
    throw gitError("invalid-branch", LANDING_MESSAGES["invalid-branch"] || "That branch name isn't valid for this repo.");
  }
  if (isProtectedTrunkName(topic)) {
    throw gitError("trunk-protected", LANDING_MESSAGES["trunk-protected"]);
  }
  await ensureRemoteExists(repoPath, remote);
  const remoteTrunk = await detectRemoteTrunk(repoPath, remote);
  let trunk;
  if (
    trunkRaw === undefined ||
    trunkRaw === null ||
    trunkRaw === ""
  ) {
    trunk = remoteTrunk;
  } else {
    if (!isValidTopicArg(trunkRaw)) {
      throw gitError("invalid-branch", LANDING_MESSAGES["invalid-branch"] || "That branch name isn't valid for this repo.");
    }
    trunk = trunkRaw;
  }
  if (
    topic === trunk ||
    topic === remoteTrunk ||
    isProtectedTrunkName(topic)
  ) {
    throw gitError("trunk-protected", LANDING_MESSAGES["trunk-protected"]);
  }
  const trunkFetched = await fetchRefSha(repoPath, remote, trunk);
  const topicFetched = await fetchRefSha(repoPath, remote, topic);
  let contained = false;
  try {
    contained = await isAncestor(repoPath, topicFetched.sha, trunkFetched.sha);
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("git-failed", LANDING_MESSAGES["git-failed"]);
  }
  if (!contained) {
    throw gitError("not-merged", LANDING_MESSAGES["not-merged"]);
  }
  let result;
  try {
    result = await runGitStatus(
      repoPath,
      ["push", remote, "--delete", `refs/heads/${topic}`],
      { timeoutMs: PUSH_TIMEOUT_MS },
    );
  } catch (err) {
    if (err?.code === "git-missing" || err?.code === "timeout") throw err;
    throw gitError("push-failed", LANDING_MESSAGES["push-failed"]);
  }
  if (result.exitCode !== 0) {
    throw gitError("push-rejected", LANDING_MESSAGES["push-rejected"]);
  }
  return {
    remote,
    topic,
    trunk,
    deletedSha: topicFetched.sha,
    trunkSha: trunkFetched.sha,
  };
}

// --- Agent collaboration write surface (commit/push/pull/log/branch) -------
// Fixed argv via execFile (never a shell). The bound clone path is resolved
// main-side; branch/remote arguments are validated before use; every failure
// carries a fixed user-safe message (raw git stderr never escapes).

function envError(err) {
  if (err?.code === "git-missing") {
    return gitError("git-missing", LANDING_MESSAGES["git-missing"]);
  }
  if (err?.code === "timeout") {
    return gitError("timeout", LANDING_MESSAGES.timeout);
  }
  return null;
}

async function currentBranchName(repoPath) {
  let result;
  try {
    result = await runGitStatus(
      repoPath,
      ["symbolic-ref", "--short", "-q", "HEAD"],
      { timeoutMs: GIT_TIMEOUT_MS },
    );
  } catch (err) {
    const env = envError(err);
    if (env) throw env;
    throw gitError("git-failed", LANDING_MESSAGES["git-failed"]);
  }
  if (result.exitCode !== 0) return null;
  return parseBranch(result.stdout);
}

async function shortHeadOrEmpty(repoPath) {
  let result;
  try {
    result = await runGitStatus(repoPath, ["rev-parse", "--short=12", "HEAD"], {
      timeoutMs: GIT_TIMEOUT_MS,
    });
  } catch (err) {
    const env = envError(err);
    if (env) throw env;
    return "";
  }
  if (result.exitCode !== 0) return "";
  const head = result.stdout.trim();
  return SHORT_HEAD_RE.test(head) ? head.slice(0, 12) : "";
}

async function gitConfigHas(repoPath, key) {
  let result;
  try {
    result = await runGitStatus(repoPath, ["config", "--get", key], {
      timeoutMs: GIT_TIMEOUT_MS,
    });
  } catch (err) {
    const env = envError(err);
    if (env) throw env;
    throw gitError("commit-failed", LANDING_MESSAGES["commit-failed"]);
  }
  return result.exitCode === 0 && result.stdout.trim().length > 0;
}

/** `-c` flags with a fallback identity for what git config leaves unset. */
async function identityArgs(repoPath) {
  const [hasName, hasEmail] = await Promise.all([
    gitConfigHas(repoPath, "user.name"),
    gitConfigHas(repoPath, "user.email"),
  ]);
  return [
    ...(hasName ? [] : ["-c", "user.name=CrewCrows Agent"]),
    ...(hasEmail ? [] : ["-c", "user.email=crewagent@localhost"]),
  ];
}

/** Parse `git ls-files -s -z` into [{mode, sha, stage, path}]. */
function parseIndexEntries(text) {
  return String(text || "")
    .split("\0")
    .map((line) => /^(\d+) ([0-9a-f]+) (\d)\t([\s\S]+)$/.exec(line))
    .filter(Boolean)
    .map(([, mode, sha, stage, file]) => ({ mode, sha, stage, path: file }));
}

async function currentBranchHasUpstream(repoPath) {
  let result;
  try {
    result = await runGitStatus(repoPath, [
      "rev-parse",
      "--abbrev-ref",
      "--symbolic-full-name",
      "@{upstream}",
    ]);
  } catch (err) {
    const env = envError(err);
    if (env) throw env;
    return false;
  }
  return result.exitCode === 0 && result.stdout.trim().length > 0;
}

async function setUpstream(repoPath, remote, branch) {
  await runGit(
    repoPath,
    ["branch", `--set-upstream-to=${remote}/${branch}`, branch],
    { timeoutMs: SWITCH_TIMEOUT_MS },
  );
}

/**
 * Stage everything (`git add -A`) and commit it on the current branch.
 * Missing user.name/user.email falls back to a fixed CrewCrows Agent
 * identity via per-command `-c` flags (existing config is preserved).
 * Clean tree resolves {clean:true, head, subject:"", files:0}.
 */
async function commitAll(repoPath, message) {
  await validateRepoRootLite(repoPath);
  if (
    typeof message !== "string" ||
    message.includes("\0") ||
    message.length > MAX_COMMIT_MESSAGE_LENGTH
  ) {
    throw gitError(
      "invalid-commit-message",
      LANDING_MESSAGES["invalid-commit-message"],
    );
  }
  const trimmed = message.trim();
  if (!trimmed || trimmed.length > MAX_COMMIT_MESSAGE_LENGTH) {
    throw gitError(
      "invalid-commit-message",
      LANDING_MESSAGES["invalid-commit-message"],
    );
  }
  if (await detectInProgress(repoPath)) {
    throw gitError("in-progress", LANDING_MESSAGES["in-progress"]);
  }
  const fail = () =>
    gitError("commit-failed", LANDING_MESSAGES["commit-failed"]);
  try {
    await runGit(repoPath, ["add", "-A"], { timeoutMs: COMMIT_TIMEOUT_MS });
  } catch (err) {
    const env = envError(err);
    if (env) throw env;
    throw fail();
  }
  let diffResult;
  try {
    diffResult = await runGitStatus(
      repoPath,
      ["diff", "--cached", "--quiet"],
      { timeoutMs: COMMIT_TIMEOUT_MS },
    );
  } catch (err) {
    const env = envError(err);
    if (env) throw env;
    throw fail();
  }
  if (diffResult.exitCode === 0) {
    const head = await shortHeadOrEmpty(repoPath);
    return { clean: true, head, subject: "", files: 0 };
  }
  if (diffResult.exitCode !== 1) throw fail();
  let namesOut;
  try {
    namesOut = await runGit(repoPath, ["diff", "--cached", "--name-only"], {
      timeoutMs: COMMIT_TIMEOUT_MS,
    });
  } catch (err) {
    const env = envError(err);
    if (env) throw env;
    throw fail();
  }
  const stagedCount = String(namesOut)
    .split(/\r?\n/)
    .filter((line) => line.length > 0).length;
  const files = Math.min(stagedCount, MAX_COMMIT_FILES);
  const commitArgs = await identityArgs(repoPath);
  commitArgs.push("commit", "-m", trimmed);
  try {
    await runGit(repoPath, commitArgs, { timeoutMs: COMMIT_TIMEOUT_MS });
  } catch (err) {
    const env = envError(err);
    if (env) throw env;
    throw fail();
  }
  const head = await shortHeadOrEmpty(repoPath);
  if (!head) throw fail();
  const subject = trimmed.split(/\r?\n/)[0].slice(0, 200);
  return { clean: false, head, subject, files };
}

/**
 * Commit only the given repo-relative paths on the current branch. Unlike
 * commitAll it leaves every other change alone, staged or not. When nothing
 * is committed, the index entries of the paths go back to what they were.
 * Runs no git hooks.
 */
async function commitPaths(repoPath, relPaths, message) {
  await validateRepoRootLite(repoPath);
  if (
    typeof message !== "string" ||
    message.includes("\0") ||
    message.length > MAX_COMMIT_MESSAGE_LENGTH
  ) {
    throw gitError(
      "invalid-commit-message",
      LANDING_MESSAGES["invalid-commit-message"],
    );
  }
  const trimmed = message.trim();
  if (!trimmed || trimmed.length > MAX_COMMIT_MESSAGE_LENGTH) {
    throw gitError(
      "invalid-commit-message",
      LANDING_MESSAGES["invalid-commit-message"],
    );
  }
  if (!Array.isArray(relPaths) || relPaths.length === 0 || relPaths.length > MAX_COMMIT_FILES) {
    throw gitError("invalid-commit-paths", LANDING_MESSAGES["invalid-commit-paths"]);
  }
  const cleanPaths = [];
  for (const raw of relPaths) {
    if (typeof raw !== "string" || !raw || raw.length > 512 || /[\0\r\n\\]/.test(raw)) {
      throw gitError("invalid-commit-paths", LANDING_MESSAGES["invalid-commit-paths"]);
    }
    if (raw.startsWith("/") || raw.split("/").some((part) => !part || part === "." || part === "..")) {
      throw gitError("invalid-commit-paths", LANDING_MESSAGES["invalid-commit-paths"]);
    }
    cleanPaths.push(raw);
  }
  if (await detectInProgress(repoPath)) {
    throw gitError("in-progress", LANDING_MESSAGES["in-progress"]);
  }
  const fail = () =>
    gitError("commit-failed", LANDING_MESSAGES["commit-failed"]);
  const run = (args) =>
    runGitStatus(repoPath, ["--literal-pathspecs", ...NO_HOOKS, ...args], {
      timeoutMs: COMMIT_TIMEOUT_MS,
    });
  const mustRun = async (args) => {
    const result = await run(args);
    if (result.exitCode !== 0) throw fail();
    return result.stdout;
  };
  const indexed = async () =>
    parseIndexEntries(
      await mustRun(["ls-files", "-s", "-z", "--", ...cleanPaths]),
    );
  let before = null;
  let headBefore = "";
  const restoreIndex = async () => {
    // Once HEAD moved the paths are committed and the new entries are right.
    if (!before || (await shortHeadOrEmpty(repoPath)) !== headBefore) return;
    const kept = new Set(before.map((entry) => entry.path));
    const added = (await indexed())
      .map((entry) => entry.path)
      .filter((file) => !kept.has(file));
    if (added.length > 0) {
      await mustRun(["update-index", "--force-remove", "--", ...added]);
    }
    if (before.length > 0) {
      await mustRun([
        "update-index",
        "--add",
        ...before.flatMap(({ mode, sha, path: file }) => [
          "--cacheinfo",
          `${mode},${sha},${file}`,
        ]),
      ]);
    }
  };
  try {
    headBefore = await shortHeadOrEmpty(repoPath);
    const entries = await indexed();
    // An unmerged path has no single entry to go back to.
    if (entries.some((entry) => entry.stage !== "0")) throw fail();
    before = entries;
    await mustRun(["add", "--", ...cleanPaths]);
    const diff = ["diff", "--cached", "--name-only", "-z"];
    const names = await mustRun([...diff, "--", ...cleanPaths]);
    const files = names.split("\0").filter(Boolean).length;
    if (files === 0) {
      await restoreIndex();
      return { clean: true, head: headBefore, subject: "", files: 0 };
    }
    const identity = await identityArgs(repoPath);
    // --only: whatever else the owner has staged stays staged, uncommitted.
    await mustRun([
      ...identity,
      "commit",
      "--only",
      "-m",
      trimmed,
      "--",
      ...cleanPaths,
    ]);
    const head = await shortHeadOrEmpty(repoPath);
    if (!head) throw fail();
    const subject = trimmed.split(/\r?\n/)[0].slice(0, 200);
    return {
      clean: false,
      head,
      subject,
      files: Math.min(files, MAX_COMMIT_FILES),
    };
  } catch (err) {
    try {
      await restoreIndex();
    } catch {
      // The commit error below is the one to report.
    }
    throw envError(err) || fail();
  }
}

/** The remote a branch pushes to: its upstream's when it has one, else origin. */
async function pushRemoteFor(repoPath, branch) {
  let remote = "origin";
  let upstreamOut;
  try {
    upstreamOut = await runGitStatus(repoPath, [
      "rev-parse",
      "--abbrev-ref",
      "--symbolic-full-name",
      `${branch}@{upstream}`,
    ]);
  } catch (err) {
    const env = envError(err);
    if (env) throw env;
    upstreamOut = { exitCode: 1, stdout: "" };
  }
  if (upstreamOut.exitCode === 0 && upstreamOut.stdout.trim()) {
    const candidate = upstreamOut.stdout.trim().split("/")[0];
    if (isValidRemoteArg(candidate)) {
      let remotes = [];
      try {
        const remoteOut = await runGit(repoPath, ["remote"]);
        remotes = remoteOut
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
      } catch (err) {
        const env = envError(err);
        if (env) throw env;
      }
      if (remotes.includes(candidate)) remote = candidate;
    }
  }
  return remote;
}

/**
 * Git LFS sends its files from a pre-push hook, which an agent's push skips,
 * so they are sent here. Without LFS files or Git LFS there is nothing to do.
 */
async function pushLfsFiles(repoPath, remote, branch) {
  const tracked = await runGitStatus(repoPath, [
    "ls-files",
    "--",
    ":(top,attr:filter=lfs)",
  ]);
  if (tracked.exitCode !== 0 || !tracked.stdout.trim()) return;
  const installed = await runGitStatus(repoPath, ["lfs", "version"]);
  if (installed.exitCode !== 0) return;
  await ensureRemoteExists(repoPath, remote);
  const sent = await runGitStatus(
    repoPath,
    ["lfs", "push", remote, `refs/heads/${branch}`],
    { timeoutMs: PUSH_TIMEOUT_MS },
  );
  if (sent.exitCode !== 0) {
    throw gitError("push-failed", LANDING_MESSAGES["push-failed"]);
  }
}

/**
 * Push the current branch (never protected trunk) to its upstream remote
 * when one exists, else origin. Uses pushTopic's explicit refspec (no
 * force) and best-effort sets upstream when the branch has none.
 */
async function pushCurrentBranch(repoPath) {
  await validateRepoRootLite(repoPath);
  const branch = await currentBranchName(repoPath);
  if (!branch) {
    throw gitError("detached", LANDING_MESSAGES.detached);
  }
  if (isProtectedTrunkName(branch)) {
    throw gitError("trunk-protected", LANDING_MESSAGES["trunk-protected"]);
  }
  const remote = await pushRemoteFor(repoPath, branch);
  await pushLfsFiles(repoPath, remote, branch);
  const pushed = await pushTopic(repoPath, remote, branch);
  let hasUpstream = false;
  try {
    hasUpstream = await currentBranchHasUpstream(repoPath);
  } catch {
    hasUpstream = true;
  }
  if (!hasUpstream) {
    try {
      await setUpstream(repoPath, remote, branch);
    } catch {
      // Best effort: the push already succeeded.
    }
  }
  return { remote, branch, head: pushed.head };
}

/**
 * Pull the current branch: when there is no upstream yet, fetch the
 * same-named branch from the given remote, set upstream, then sync via
 * the existing fetch+ff/rebase engine.
 */
async function pullCurrentBranch(repoPath, remoteRaw = "origin") {
  await validateRepoRootLite(repoPath);
  const branch = await currentBranchName(repoPath);
  if (!branch) {
    throw gitError("detached", LANDING_MESSAGES.detached);
  }
  const remote = remoteRaw === undefined ? "origin" : remoteRaw;
  let hasUpstream = false;
  try {
    hasUpstream = await currentBranchHasUpstream(repoPath);
  } catch (err) {
    const env = envError(err);
    if (env) throw env;
  }
  if (!hasUpstream) {
    try {
      await fetchRef(repoPath, remote, branch);
    } catch (err) {
      const env = envError(err);
      if (env) throw env;
      const code = typeof err?.code === "string" && err.code ? err.code : "";
      if (
        [
          "invalid-remote",
          "invalid-branch",
          "ref-not-found",
          "fetch-failed",
          "not-a-repo",
          "not-root",
          "git-failed",
        ].includes(code)
      ) {
        throw gitError(
          code,
          SYNC_MESSAGES[code] ||
            LANDING_MESSAGES[code] ||
            LANDING_MESSAGES["fetch-failed"],
        );
      }
      throw gitError("fetch-failed", LANDING_MESSAGES["fetch-failed"]);
    }
    try {
      await setUpstream(repoPath, remote, branch);
    } catch (err) {
      const env = envError(err);
      if (env) throw env;
      throw gitError("fetch-failed", LANDING_MESSAGES["fetch-failed"]);
    }
  }
  try {
    const result = await syncRepo(repoPath);
    return { outcome: result.outcome, status: result.status };
  } catch (err) {
    const env = envError(err);
    if (env) throw env;
    const code = typeof err?.code === "string" && err.code ? err.code : "";
    if (code) {
      throw gitError(
        code,
        SYNC_MESSAGES[code] ||
          LANDING_MESSAGES[code] ||
          LANDING_MESSAGES["merge-failed"],
      );
    }
    throw gitError("merge-failed", LANDING_MESSAGES["merge-failed"]);
  }
}

function recentCommitLimit(limitRaw) {
  if (limitRaw === undefined || limitRaw === null || limitRaw === "") {
    return DEFAULT_RECENT_COMMITS;
  }
  let value = NaN;
  if (typeof limitRaw === "number") value = limitRaw;
  else if (typeof limitRaw === "string" && /^\d+$/.test(limitRaw.trim())) {
    value = Number(limitRaw.trim());
  }
  if (!Number.isFinite(value)) return DEFAULT_RECENT_COMMITS;
  return Math.max(1, Math.min(MAX_RECENT_COMMITS, Math.trunc(value)));
}

function parseRecentCommits(text) {
  const commits = [];
  for (const rawLine of String(text || "").split("\n")) {
    if (commits.length >= MAX_RECENT_COMMITS) break;
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length < 4) continue;
    const [sha, author, date, ...subjectParts] = parts;
    if (!SHORT_HEAD_RE.test(sha)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    commits.push({
      sha,
      author: author.slice(0, 128),
      date,
      subject: subjectParts.join("\t").slice(0, 200),
    });
  }
  return commits;
}

/** Recent commits newest-first as [{sha, author, date, subject}] (max 20). */
async function recentCommits(repoPath, limitRaw = DEFAULT_RECENT_COMMITS) {
  await validateRepoRootLite(repoPath);
  const limit = recentCommitLimit(limitRaw);
  let result;
  try {
    result = await runGitStatus(
      repoPath,
      [
        "log",
        "-n",
        String(limit),
        "--date=short",
        "--pretty=format:%h%x09%an%x09%ad%x09%s",
      ],
      { timeoutMs: COMMIT_TIMEOUT_MS },
    );
  } catch (err) {
    const env = envError(err);
    if (env) throw env;
    throw gitError("git-failed", LANDING_MESSAGES["git-failed"]);
  }
  if (result.exitCode === 128) return [];
  if (result.exitCode !== 0) {
    throw gitError("git-failed", LANDING_MESSAGES["git-failed"]);
  }
  return parseRecentCommits(result.stdout);
}

/**
 * Create and switch to a new branch, or switch to an existing local one.
 * Existing protected trunk branches may be switched to; creating a new
 * main/master is refused. Best-effort sets origin/<branch> upstream when
 * that remote-tracking ref exists and no upstream is configured.
 */
async function createOrSwitchBranch(repoPath, branchRaw) {
  await validateRepoRootLite(repoPath);
  if (!isValidTopicArg(branchRaw)) {
    throw gitError("invalid-branch", LANDING_MESSAGES["invalid-branch"]);
  }
  const branch = branchRaw;
  let branches;
  try {
    branches = await listBranches(repoPath);
  } catch (err) {
    const env = envError(err);
    if (env) throw env;
    const code = typeof err?.code === "string" && err.code ? err.code : "";
    throw gitError(
      code || "git-failed",
      SYNC_MESSAGES[code] ||
        LANDING_MESSAGES[code] ||
        LANDING_MESSAGES["git-failed"],
    );
  }
  const exists = branches.some((entry) => entry.name === branch);
  let created = false;
  let status;
  if (exists) {
    const switched = await switchBranch(repoPath, branch);
    status = switched.status;
  } else {
    if (isProtectedTrunkName(branch)) {
      throw gitError("trunk-protected", LANDING_MESSAGES["trunk-protected"]);
    }
    try {
      await runGit(repoPath, ["switch", "--quiet", "-c", branch], {
        timeoutMs: SWITCH_TIMEOUT_MS,
      });
    } catch (err) {
      const env = envError(err);
      if (env) throw env;
      throw gitError("switch-failed", SYNC_MESSAGES["switch-failed"]);
    }
    created = true;
    try {
      status = await introspect(repoPath);
    } catch (err) {
      const env = envError(err);
      if (env) throw env;
      const code =
        typeof err?.code === "string" && err.code ? err.code : "git-failed";
      throw gitError(
        code,
        SYNC_MESSAGES[code] ||
          LANDING_MESSAGES[code] ||
          LANDING_MESSAGES["git-failed"],
      );
    }
  }
  try {
    const hasUpstream = await currentBranchHasUpstream(repoPath);
    if (!hasUpstream) {
      const remoteRef = `refs/remotes/origin/${branch}`;
      const check = await runGitStatus(repoPath, [
        "rev-parse",
        "--verify",
        "--quiet",
        `${remoteRef}^{commit}`,
      ]);
      if (check.exitCode === 0) {
        await setUpstream(repoPath, "origin", branch);
      }
    }
  } catch {
    // Best effort: missing origin/ref or config failure never fails switch.
  }
  return { branch, created, status };
}

/**
 * Fetch the remote commit that new work for `branch` builds on: the branch
 * itself, or the remote's default branch while it doesn't exist. Resolves
 * {remote, branch, sha}. Never uses a local branch.
 */
async function fetchRemoteBase(repoPath, branch) {
  await validateRepoRootLite(repoPath);
  if (!isValidTopicArg(branch)) {
    throw gitError("invalid-branch", LANDING_MESSAGES["invalid-branch"]);
  }
  const remote = await pushRemoteFor(repoPath, branch);
  await ensureRemoteExists(repoPath, remote);
  const fetchBase = async (name) => {
    try {
      const { sha } = await fetchRefSha(repoPath, remote, name);
      return { remote, branch: name, sha };
    } catch (err) {
      if (err?.code === "ref-not-found") return null;
      throw err;
    }
  };
  const existing = await fetchBase(branch);
  if (existing) return existing;
  const trunk = await detectRemoteTrunk(repoPath, remote);
  for (const name of new Set([trunk, "main", "master"])) {
    const base = await fetchBase(name);
    if (base) return base;
  }
  const heads = await listRemoteBranches(repoPath, remote);
  const only = heads.length === 1 ? await fetchBase(heads[0].name) : null;
  if (only) return only;
  const code = heads.length === 0 ? "remote-empty" : "no-default-branch";
  throw gitError(code, LANDING_MESSAGES[code]);
}

/** True when every existing entry among `dirs` is a real folder in `sha`. */
async function areFoldersInCommit(repoPath, sha, dirs) {
  const out = await runGit(repoPath, ["ls-tree", "-z", sha, "--", ...dirs]);
  return out
    .split("\0")
    .filter(Boolean)
    .every((line) => line.startsWith("040000 tree "));
}

/** package.json and lock files tracked in a worktree, outside node_modules. */
async function listDependencyFiles(repoPath) {
  const out = await runGit(repoPath, [
    "ls-files",
    "-z",
    "--",
    ...DEPENDENCY_FILES.map((name) => `:(glob)**/${name}`),
  ]);
  return out
    .split("\0")
    .filter((file) => file && !file.split("/").includes("node_modules"));
}

module.exports = {
  introspect,
  parseAheadBehind,
  parseBranch,
  parseBranchList,
  parsePorcelain,
  parseRemoteHeads,
  parseDiffNumstat,
  parseCommitLog,
  parseMergeTreeOutput,
  detectInProgress,
  decideSync,
  syncRepo,
  listBranches,
  switchBranch,
  listRemoteBranches,
  fetchRef,
  pushTopic,
  diffStat,
  commitRange,
  mergeTreeCheck,
  createScratchWorktree,
  removeScratchWorktree,
  runVerify,
  landTopic,
  deleteRemoteBranch,
  resolveCommit,
  revParseExists,
  isAncestor,
  commitAll: withoutHooks(commitAll),
  commitPaths,
  isProtectedTrunkName,
  pushCurrentBranch: withoutHooks(pushCurrentBranch),
  pullCurrentBranch: withoutHooks(pullCurrentBranch),
  recentCommits,
  createOrSwitchBranch: withoutHooks(createOrSwitchBranch),
  fetchRemoteBase,
  areFoldersInCommit,
  pushCommit,
  listDependencyFiles,
  parseRecentCommits,
  messageForCode,
  LANDING_MESSAGES,
  BRANCH_RE,
};
