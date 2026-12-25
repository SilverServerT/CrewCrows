// Bringing a bound clone up to date and switching its branch.

const {
  FETCH_TIMEOUT_MS,
  MERGE_TIMEOUT_MS,
  REMOTE_RE,
  SYNC_MESSAGES,
  gitError,
  runGit,
  sanitizeSyncError,
  syncOpError,
} = require("./run.cjs");
const {
  isValidBranchArg,
  introspect,
  detectInProgress,
  introspectForSync,
  listBranches,
} = require("./status.cjs");

const SWITCH_TIMEOUT_MS = 30_000;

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
  SWITCH_TIMEOUT_MS,
  decideSync,
  syncRepo,
  switchBranch,
};
