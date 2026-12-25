// Running git: fixed argv, timeouts, capped output and the coded, user-safe
// errors. Raw git stderr never leaves this file.

const { AsyncLocalStorage } = require("node:async_hooks");
const { execFile } = require("node:child_process");

const GIT_TIMEOUT_MS = 10_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const FETCH_TIMEOUT_MS = 60_000;
const MERGE_TIMEOUT_MS = 30_000;
const REMOTE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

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

function envError(err) {
  if (err?.code === "git-missing") {
    return gitError("git-missing", LANDING_MESSAGES["git-missing"]);
  }
  if (err?.code === "timeout") {
    return gitError("timeout", LANDING_MESSAGES.timeout);
  }
  return null;
}

module.exports = {
  GIT_TIMEOUT_MS,
  FETCH_TIMEOUT_MS,
  MERGE_TIMEOUT_MS,
  REMOTE_RE,
  SYNC_MESSAGES,
  LANDING_MESSAGES,
  NO_HOOKS,
  withoutHooks,
  gitError,
  messageForCode,
  runGitStatus,
  runGit,
  sanitizeSyncError,
  syncOpError,
  envError,
};
