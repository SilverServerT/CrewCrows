// What landing a topic branch needs: diff, commits, trial merge, land, clean up.

const {
  MERGE_TIMEOUT_MS,
  LANDING_MESSAGES,
  gitError,
  runGitStatus,
  runGit,
} = require("./run.cjs");
const {
  validateRepoRootLite,
} = require("./status.cjs");
const {
  PUSH_TIMEOUT_MS,
  FULL_SHA_RE,
  REQUESTED_SHA_RE,
  isProtectedTrunkName,
  isValidTopicArg,
  ensureRemoteExists,
  resolveCommitRef,
  isAncestor,
  fetchRefSha,
  classifyPushFailure,
  detectRemoteTrunk,
} = require("./remote.cjs");

const DIFF_TIMEOUT_MS = 30_000;
const MAX_DIFF_FILES = 100;
const MAX_COMMITS = 50;
const MAX_CONFLICTS = 100;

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

module.exports = {
  parseDiffNumstat,
  diffStat,
  parseCommitLog,
  commitRange,
  parseMergeTreeOutput,
  mergeTreeCheck,
  landTopic,
  deleteRemoteBranch,
};
