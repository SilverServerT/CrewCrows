// Commit, push, pull, log and branch for agents working in the bound clone.
// Branch and remote arguments are validated first.

const {
  GIT_TIMEOUT_MS,
  SYNC_MESSAGES,
  LANDING_MESSAGES,
  NO_HOOKS,
  gitError,
  runGitStatus,
  runGit,
  envError,
  withoutHooks,
} = require("./run.cjs");
const {
  SHORT_HEAD_RE,
  parseBranch,
  introspect,
  detectInProgress,
  validateRepoRootLite,
  listBranches,
} = require("./status.cjs");
const {
  SWITCH_TIMEOUT_MS,
  syncRepo,
  switchBranch,
} = require("./sync.cjs");
const {
  PUSH_TIMEOUT_MS,
  isProtectedTrunkName,
  isValidRemoteArg,
  isValidTopicArg,
  ensureRemoteExists,
  listRemoteBranches,
  fetchRefSha,
  fetchRef,
  pushTopic,
  detectRemoteTrunk,
} = require("./remote.cjs");

const { isSecretPath } = require("../secretFiles.cjs");

const COMMIT_TIMEOUT_MS = 30_000;
const UNSTAGE_BATCH = 100;
const MAX_COMMIT_MESSAGE_LENGTH = 2000;
const MAX_COMMIT_FILES = 200;
const MAX_RECENT_COMMITS = 20;
const DEFAULT_RECENT_COMMITS = 10;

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
 * Take newly added files that can hold passwords or keys out of the index
 * again; they stay on disk. Agents can't read those files, and a commit they
 * push would show them. Files the project already keeps are left as they are.
 * Resolves how many were taken out.
 */
async function unstageNewSecrets(repoPath) {
  const run = (args) =>
    runGit(repoPath, ["--literal-pathspecs", ...args], {
      timeoutMs: COMMIT_TIMEOUT_MS,
    });
  const added = await run([
    "diff", "--cached", "--name-only", "--no-renames", "--diff-filter=A", "-z",
  ]);
  const secrets = added.split("\0").filter((file) => file && isSecretPath(file));
  for (let at = 0; at < secrets.length; at += UNSTAGE_BATCH) {
    const batch = secrets.slice(at, at + UNSTAGE_BATCH);
    await run(["rm", "--cached", "--quiet", "--force", "--", ...batch]);
  }
  return secrets.length;
}

/**
 * Stage everything (`git add -A`), except new secret files, and commit it on
 * the current branch. `skipped` counts the files left out.
 * Missing user.name/user.email falls back to a fixed CrewCrows Agent
 * identity via per-command `-c` flags (existing config is preserved).
 * Clean tree resolves {clean:true, head, subject:"", files:0, skipped}.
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
  let skipped = 0;
  try {
    await runGit(repoPath, ["add", "-A"], { timeoutMs: COMMIT_TIMEOUT_MS });
    skipped = await unstageNewSecrets(repoPath);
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
    return { clean: true, head, subject: "", files: 0, skipped };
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
  return { clean: false, head, subject, files, skipped };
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

module.exports = {
  commitAll: withoutHooks(commitAll),
  commitPaths,
  pushCurrentBranch: withoutHooks(pushCurrentBranch),
  pullCurrentBranch: withoutHooks(pullCurrentBranch),
  parseRecentCommits,
  recentCommits,
  createOrSwitchBranch: withoutHooks(createOrSwitchBranch),
  fetchRemoteBase,
  areFoldersInCommit,
};
