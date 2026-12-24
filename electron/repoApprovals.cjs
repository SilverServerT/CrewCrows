/**
 * Ties build/verify approvals to the repo contents they were given for, and
 * keeps those commands from overlapping with changes to the repo.
 * Pure Node so it is checked with node:test without Electron.
 */
const fs = require("node:fs");
const path = require("node:path");

const APPROVAL_KINDS = ["build", "verify"];

/** One key per repo, whichever path (symlink, trailing slash) reached it. */
function repoKeyFor(repoPath) {
  try {
    return fs.realpathSync.native(repoPath);
  } catch {
    return path.resolve(repoPath);
  }
}

/**
 * Approval key for one command in one repo. `ref` is set when the command
 * runs at a specific commit instead of in the working tree.
 */
function repoCommandKey(kind, repoKey, argvKey, ref = "") {
  return `${kind}:${repoKey}:${ref}:${argvKey}`;
}

const BUSY_MESSAGES = {
  change:
    "This repo is being changed right now (sync, commit or file write). Try again when that is done.",
  command:
    "A build or verify command is running in this repo. Try again when it finishes.",
};

/**
 * Keeps commands and repo changes apart, per repo, and drops approvals when a
 * repo changes. While one kind is active the other is refused, never queued:
 * nothing waits, so nothing can deadlock. Work of the same kind may overlap.
 */
function createRepoGuard({ approver }) {
  const active = new Map(); // repoKey -> { kind, count }

  /** Runs fn while holding the repo. Everything up to fn is synchronous. */
  async function hold(repoKey, kind, fn) {
    const current = active.get(repoKey);
    if (current && current.kind !== kind) {
      return { ok: false, code: "repo-busy", error: BUSY_MESSAGES[current.kind] };
    }
    active.set(repoKey, { kind, count: (current?.count ?? 0) + 1 });
    try {
      return await fn();
    } finally {
      const { count } = active.get(repoKey);
      if (count > 1) active.set(repoKey, { kind, count: count - 1 });
      else active.delete(repoKey);
    }
  }

  const clearApprovals = (repoKey) => {
    for (const kind of APPROVAL_KINDS) {
      approver.clearByPrefix(`${kind}:${repoKey}:`);
    }
  };

  return {
    /** Approval check plus command, for commands that run in the repo itself. */
    runCommand: (repoKey, fn) => hold(repoKey, "command", fn),

    /**
     * Wraps an IPC listener that can change a repo's files, HEAD or binding.
     * Approvals are dropped afterwards, also when it fails, because the
     * scripts an approved command runs may differ. `resolveRepo` gets the
     * listener's arguments and returns the bound repo path or null; it is
     * read twice because a rebind changes the answer.
     */
    changesRepo: (resolveRepo, listener) => async (...args) => {
      const currentKey = () => {
        const repoPath = resolveRepo(...args);
        return repoPath ? repoKeyFor(repoPath) : null;
      };
      const before = currentKey();
      const change = async () => {
        try {
          return await listener(...args);
        } finally {
          const after = currentKey();
          if (before) clearApprovals(before);
          if (after) clearApprovals(after);
        }
      };
      return before ? hold(before, "change", change) : change();
    },
  };
}

module.exports = { repoKeyFor, repoCommandKey, createRepoGuard };
