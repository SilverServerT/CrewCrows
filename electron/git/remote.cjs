// Names, commits and pushes on the remote. No force flags, no URL arguments,
// no peer-supplied paths. Every refusal throws a coded error.

const {
  FETCH_TIMEOUT_MS,
  MERGE_TIMEOUT_MS,
  REMOTE_RE,
  LANDING_MESSAGES,
  gitError,
  runGitStatus,
  runGit,
} = require("./run.cjs");
const {
  MAX_BRANCHES,
  isValidBranchArg,
  validateRepoRootLite,
} = require("./status.cjs");

const PUSH_TIMEOUT_MS = 120_000;
const MAX_REMOTE_BRANCHES = MAX_BRANCHES;
const PROTECTED_TRUNK_NAMES = new Set(["main", "master"]);
const FULL_SHA_RE = /^[0-9a-f]{40,64}$/;
const REQUESTED_SHA_RE = /^[0-9a-fA-F]{40,64}$/;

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
 * Push one topic branch to the remote via an explicit refspec with no force
 * flags. Never trunk: main, master or the remote's own default branch.
 * Non-fast-forward pushes are rejected by git and mapped to coded errors.
 * Returns {remote, topic, head}.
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
  if (topic === (await detectRemoteTrunk(repoPath, remote))) {
    throw gitError("trunk-protected", LANDING_MESSAGES["trunk-protected"]);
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

module.exports = {
  PUSH_TIMEOUT_MS,
  FULL_SHA_RE,
  REQUESTED_SHA_RE,
  isProtectedTrunkName,
  isValidRemoteArg,
  isValidTopicArg,
  ensureRemoteExists,
  resolveCommitRef,
  resolveCommit,
  revParseExists,
  isAncestor,
  parseRemoteHeads,
  listRemoteBranches,
  fetchRefSha,
  fetchRef,
  classifyPushFailure,
  pushTopic,
  pushCommit,
  detectRemoteTrunk,
};
