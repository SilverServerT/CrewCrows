// Parser checks for gitRunner.cjs — run with: node --test electron/gitRunner.check.cjs
// (node:test style; vitest cannot be require()'d from CommonJS.)
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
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
  revParseExists,
  isAncestor,
  commitAll: runnerCommitAll,
  commitPaths,
  pushCurrentBranch,
  pullCurrentBranch,
  recentCommits,
  createOrSwitchBranch,
} = require("./gitRunner.cjs");

describe("parsePorcelain", () => {
  it("clean tree is not dirty", () => {
    assert.deepEqual(parsePorcelain(""), {
      dirty: false,
      trackedDirty: false,
      untracked: 0,
      capped: false,
    });
  });

  it("counts tracked modifications and untracked entries", () => {
    const out = parsePorcelain(" M src/a.ts\n?? notes.txt\nA  src/b.ts\n");
    assert.equal(out.dirty, true);
    assert.equal(out.trackedDirty, true);
    assert.equal(out.untracked, 1);
    assert.equal(out.capped, false);
  });

  it("untracked-only is dirty but not trackedDirty", () => {
    const out = parsePorcelain("?? notes.txt\n?? scratch/\n");
    assert.equal(out.dirty, true);
    assert.equal(out.trackedDirty, false);
    assert.equal(out.untracked, 2);
    assert.equal(out.capped, false);
  });
});

describe("parseAheadBehind", () => {
  it("parses rev-list counts", () => {
    assert.deepEqual(parseAheadBehind("2\t3\n"), { ahead: 2, behind: 3 });
    assert.deepEqual(parseAheadBehind("0\t0\n"), { ahead: 0, behind: 0 });
  });

  it("rejects garbage", () => {
    assert.equal(parseAheadBehind(""), null);
    assert.equal(parseAheadBehind("fatal: no upstream\n"), null);
    assert.equal(parseAheadBehind("1 2\n"), null);
  });
});

describe("parseBranch", () => {
  it("accepts ordinary branch names", () => {
    assert.equal(parseBranch("crew-whisper-playback\n"), "crew-whisper-playback");
    assert.equal(parseBranch("feat/ui-2"), "feat/ui-2");
  });

  it("detached or odd output reads as null", () => {
    assert.equal(parseBranch(""), null);
    assert.equal(parseBranch("-leading-dash"), null);
    assert.equal(parseBranch("has space"), null);
  });
});

describe("parseBranchList", () => {
  it("parses the current marker and non-current branches", () => {
    // Real git writes " " (space), not "", for non-current branches.
    const text =
      "main\tabc123def456\t*\n" +
      "feature-x\t0123456789ab\t \n" +
      "feat/ui\tdeadbeefcafe\t\n";
    assert.deepEqual(parseBranchList(text), [
      { name: "main", head: "abc123def456", current: true },
      { name: "feature-x", head: "0123456789ab", current: false },
      { name: "feat/ui", head: "deadbeefcafe", current: false },
    ]);
  });

  it("caps the list at 200 entries", () => {
    const lines = Array.from({ length: 205 }, (_, i) =>
      i === 0
        ? `branch-${i}\t0123456789ab\t*`
        : `branch-${i}\t0123456789ab\t`,
    );
    const out = parseBranchList(lines.join("\n"));
    assert.equal(out.length, 200);
    assert.equal(out[0].name, "branch-0");
    assert.equal(out[0].current, true);
    assert.equal(out[199].name, "branch-199");
  });

  it("skips malformed lines", () => {
    const text =
      "no-tabs-here\n" +
      "only\ttwofields\n" +
      "too\tmany\tfields\there\n" +
      "badhead\tzzzzzzzz\t*\n" +
      "emptyhead\t\t*\n" +
      "badmarker\tabc123def456\t?\n" +
      "\n" +
      "ok-branch\tabc123def456\t*\n";
    assert.deepEqual(parseBranchList(text), [
      { name: "ok-branch", head: "abc123def456", current: true },
    ]);
  });

  it("skips invalid branch names", () => {
    const text =
      "-leading-dash\tabc123def456\t*\n" +
      "has space\tabc123def456\t\n" +
      "../evil\tabc123def456\t\n" +
      "\tabc123def456\t\n" +
      "good-branch\t0123456789ab\t*\n";
    assert.deepEqual(parseBranchList(text), [
      { name: "good-branch", head: "0123456789ab", current: true },
    ]);
  });

  it("never throws on empty or non-string input", () => {
    assert.deepEqual(parseBranchList(""), []);
    assert.deepEqual(parseBranchList(null), []);
    assert.deepEqual(parseBranchList(undefined), []);
    assert.deepEqual(parseBranchList(42), []);
  });
});

describe("decideSync", () => {
  const base = {
    trackedDirty: false,
    detached: false,
    hasUpstream: true,
    ahead: 0,
    behind: 0,
    inProgress: false,
  };
  const noUpstream = { action: "refuse", reason: "no-upstream" };
  const rows = [
    // Refusal precedence: in-progress > dirty > detached > no-upstream.
    [
      { ...base, inProgress: true, trackedDirty: true, detached: true },
      { action: "refuse", reason: "in-progress" },
    ],
    [
      { ...base, trackedDirty: true, detached: true, hasUpstream: false },
      { action: "refuse", reason: "dirty" },
    ],
    [
      { ...base, detached: true, hasUpstream: false },
      { action: "refuse", reason: "detached" },
    ],
    [{ ...base, hasUpstream: false, ahead: 2, behind: 3 }, noUpstream],
    // Null / malformed counts are read as "no upstream", never guessed.
    [{ ...base, ahead: null, behind: null }, noUpstream],
    [{ ...base, ahead: null, behind: 0 }, noUpstream],
    [{ ...base, ahead: 0, behind: null }, noUpstream],
    [{ ...base, ahead: "2", behind: 0 }, noUpstream],
    [{ ...base, ahead: -1, behind: 0 }, noUpstream],
    [{ ...base, ahead: 1.5, behind: 0 }, noUpstream],
    [{ ...base, ahead: 0, behind: -2 }, noUpstream],
    // Counts.
    [{ ...base, ahead: 0, behind: 0 }, { action: "noop", reason: "up-to-date" }],
    [{ ...base, ahead: 2, behind: 0 }, { action: "noop", reason: "ahead-only" }],
    [{ ...base, ahead: 0, behind: 3 }, { action: "ff" }],
    [{ ...base, ahead: 1, behind: 1 }, { action: "rebase" }],
    [{ ...base, ahead: 5, behind: 2 }, { action: "rebase" }],
    // Untracked-only dirtiness never reaches this helper (trackedDirty
    // false) and proceeds below; empty input reads as no-upstream.
    [{}, noUpstream],
  ];
  for (const [input, expected] of rows) {
    it(`decides ${JSON.stringify(input)}`, () => {
      assert.deepEqual(decideSync(input), expected);
    });
  }

  it("tolerates missing input entirely", () => {
    assert.deepEqual(decideSync(), noUpstream);
    assert.deepEqual(decideSync(null), noUpstream);
  });
});

// --- Integration: real git repos under a temp bare remote -------------------

// CI runners have no git identity configured; syncRepo/switchBranch spawn
// git with this process's env, so give them one for the temp rigs.
process.env.GIT_AUTHOR_NAME ||= "T";
process.env.GIT_AUTHOR_EMAIL ||= "a@b.c";
process.env.GIT_COMMITTER_NAME ||= "T";
process.env.GIT_COMMITTER_EMAIL ||= "a@b.c";

function git(cwd, args) {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      // Temp-repo rigs must not depend on the host's git config: force
      // identity (CI runners have none, so rebase fails) and raw line
      // endings (Windows runners default core.autocrlf=true).
      [
        "-c",
        "core.autocrlf=false",
        "-c",
        "user.name=T",
        "-c",
        "user.email=a@b.c",
        ...args,
      ],
      {
        cwd,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        shell: false,
      },
      (error, stdout, stderr) => {
        if (error) {
          error.stderrText = String(stderr || "");
          reject(error);
          return;
        }
        resolve(String(stdout));
      },
    );
  });
}

async function commitAll(cwd, message) {
  await git(cwd, ["add", "-A"]);
  await git(cwd, [
    "-c",
    "user.email=a@b.c",
    "-c",
    "user.name=T",
    "commit",
    "-m",
    message,
  ]);
}

async function headOf(cwd) {
  return (await git(cwd, ["rev-parse", "HEAD"])).trim();
}

/** Read a worktree file with line endings normalized (Windows autocrlf). */
async function readText(cwd, name) {
  const text = await fs.promises.readFile(path.join(cwd, name), "utf8");
  return text.replace(/\r\n/g, "\n");
}

/** Bare remote + cloneA/cloneB seeded with a single commit on main. */
async function makeRig(seedFiles) {
  const root = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "gitrunner-check-"),
  );
  const remote = path.join(root, "remote.git");
  const cloneA = path.join(root, "cloneA");
  const cloneB = path.join(root, "cloneB");
  try {
    await git(root, ["init", "--bare", "-b", "main", remote]);
    await git(root, ["clone", remote, cloneA]);
    for (const [name, content] of Object.entries(seedFiles)) {
      await fs.promises.writeFile(path.join(cloneA, name), content);
    }
    await commitAll(cloneA, "seed");
    await git(cloneA, ["push", "origin", "main"]);
    await git(root, ["clone", remote, cloneB]);
    return { root, remote, cloneA, cloneB };
  } catch (err) {
    await fs.promises.rm(root, { recursive: true, force: true });
    throw err;
  }
}

async function withRig(seedFiles, fn) {
  const rig = await makeRig(seedFiles);
  try {
    await fn(rig);
  } finally {
    await fs.promises.rm(rig.root, { recursive: true, force: true });
  }
}

/** Rig + local feature-x branch (distinct commit) in cloneA, back on main. */
async function withBranchRig(fn) {
  await withRig({ "file1.txt": "one\n" }, async (rig) => {
    const { cloneA } = rig;
    await git(cloneA, ["switch", "-c", "feature-x"]);
    await fs.promises.writeFile(
      path.join(cloneA, "feature.txt"),
      "feature\n",
    );
    await commitAll(cloneA, "feature commit");
    const featureHead = await headOf(cloneA);
    await git(cloneA, ["switch", "main"]);
    const mainHead = await headOf(cloneA);
    await fn({ ...rig, featureHead, mainHead });
  });
}

describe("syncRepo integration (temp bare remote)", () => {
  it("(a) fast-forwards a clean behind clone", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA, cloneB }) => {
      await fs.promises.writeFile(path.join(cloneB, "file2.txt"), "two\n");
      await commitAll(cloneB, "b change");
      await git(cloneB, ["push", "origin", "main"]);
      const remoteHead = await headOf(cloneB);

      const { outcome, status } = await syncRepo(cloneA);

      assert.equal(outcome, "ff");
      assert.equal(await headOf(cloneA), remoteHead);
      assert.equal(status.head, remoteHead.slice(0, 12));
      assert.equal(status.trackedDirty, false);
      assert.equal(
        await readText(cloneA, "file2.txt"),
        "two\n",
      );
    });
  });

  it("(b) refuses a tracked-dirty clone and leaves HEAD unchanged", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      const before = await headOf(cloneA);
      await fs.promises.appendFile(
        path.join(cloneA, "file1.txt"),
        "dirty edit\n",
      );

      await assert.rejects(syncRepo(cloneA), (err) => {
        assert.equal(err.code, "dirty");
        assert.equal(err.stderr, undefined);
        return true;
      });
      assert.equal(await headOf(cloneA), before);
    });
  });

  it("(c) rebases a clean diverged stack onto the new upstream", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA, cloneB }) => {
      await fs.promises.appendFile(path.join(cloneA, "file1.txt"), "A local\n");
      await commitAll(cloneA, "a local commit");
      const aBefore = await headOf(cloneA);

      await fs.promises.writeFile(path.join(cloneB, "file2.txt"), "B remote\n");
      await commitAll(cloneB, "b remote commit");
      await git(cloneB, ["push", "origin", "main"]);
      const bHead = await headOf(cloneB);

      const { outcome, status } = await syncRepo(cloneA);

      assert.equal(outcome, "rebased");
      assert.equal(await detectInProgress(cloneA), false);
      assert.notEqual(await headOf(cloneA), aBefore);
      // A now sits on top of B's commit and carries both changes.
      await git(cloneA, ["merge-base", "--is-ancestor", bHead, "HEAD"]);
      assert.equal(status.ahead, 1);
      assert.equal(status.behind, 0);
      assert.match(
        await readText(cloneA, "file1.txt"),
        /A local/,
      );
      assert.equal(
        await readText(cloneA, "file2.txt"),
        "B remote\n",
      );
    });
  });

  it("(d) aborts a conflicted rebase and restores the local stack intact", async () => {
    await withRig(
      { "file1.txt": "shared line\n" },
      async ({ cloneA, cloneB }) => {
        await fs.promises.writeFile(
          path.join(cloneA, "file1.txt"),
          "A version\n",
        );
        await commitAll(cloneA, "a conflicting commit");
        const aHead = await headOf(cloneA);

        await fs.promises.writeFile(
          path.join(cloneB, "file1.txt"),
          "B version\n",
        );
        await commitAll(cloneB, "b conflicting commit");
        await git(cloneB, ["push", "origin", "main"]);

        const { outcome } = await syncRepo(cloneA);

        assert.equal(outcome, "conflict");
        assert.equal(await detectInProgress(cloneA), false);
        await assert.rejects(
          fs.promises.access(path.join(cloneA, ".git", "rebase-merge")),
        );
        // Aborted: HEAD and the worktree file still hold A's local change.
        assert.equal(await headOf(cloneA), aHead);
        assert.equal(
          await readText(cloneA, "file1.txt"),
          "A version\n",
        );
      },
    );
  });

  it("detectInProgress probes git-dir markers", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      assert.equal(await detectInProgress(cloneA), false);
      await fs.promises.mkdir(path.join(cloneA, ".git", "rebase-merge"));
      assert.equal(await detectInProgress(cloneA), true);
    });
  });
});

describe("branch switching integration (temp repos)", () => {
  it("(a) listBranches shows main (current) and feature-x", async () => {
    await withBranchRig(async ({ cloneA, featureHead, mainHead }) => {
      const branches = await listBranches(cloneA);
      const byName = new Map(branches.map((b) => [b.name, b]));
      assert.equal(byName.size, 2);
      assert.deepEqual(byName.get("main"), {
        name: "main",
        head: mainHead.slice(0, 12),
        current: true,
      });
      assert.deepEqual(byName.get("feature-x"), {
        name: "feature-x",
        head: featureHead.slice(0, 12),
        current: false,
      });
    });
  });

  it("(b) switchBranch cleanly switches to feature-x", async () => {
    await withBranchRig(async ({ cloneA, featureHead }) => {
      const { status } = await switchBranch(cloneA, "feature-x");

      assert.equal(status.branch, "feature-x");
      assert.equal(status.head, featureHead.slice(0, 12));
      assert.equal(await headOf(cloneA), featureHead);
      assert.equal(
        await readText(cloneA, "feature.txt"),
        "feature\n",
      );
    });
  });

  it("(c) tracked-dirty refuses with code dirty, HEAD unchanged", async () => {
    await withBranchRig(async ({ cloneA }) => {
      const before = await headOf(cloneA);
      await fs.promises.appendFile(
        path.join(cloneA, "file1.txt"),
        "dirty edit\n",
      );

      await assert.rejects(switchBranch(cloneA, "feature-x"), (err) => {
        assert.equal(err.code, "dirty");
        assert.equal(err.stderr, undefined);
        return true;
      });
      assert.equal(await headOf(cloneA), before);
      assert.equal((await introspect(cloneA)).branch, "main");
    });
  });

  it("(d) unknown branch refuses with invalid-branch", async () => {
    await withBranchRig(async ({ cloneA }) => {
      const before = await headOf(cloneA);

      await assert.rejects(switchBranch(cloneA, "nope"), (err) => {
        assert.equal(err.code, "invalid-branch");
        assert.equal(err.stderr, undefined);
        return true;
      });
      assert.equal(await headOf(cloneA), before);
    });
  });

  it("(e) traversal / leading-dash / dotted names refuse invalid-branch", async () => {
    await withBranchRig(async ({ cloneA }) => {
      const before = await headOf(cloneA);
      for (const bad of ["../evil", "-x", "a..b", "foo/", "foo."]) {
        await assert.rejects(switchBranch(cloneA, bad), (err) => {
          assert.equal(err.code, "invalid-branch");
          assert.equal(err.stderr, undefined);
          return true;
        });
      }
      assert.equal(await headOf(cloneA), before);
    });
  });

  it("(f) detached HEAD can switch to a named branch", async () => {
    await withBranchRig(async ({ cloneA, mainHead }) => {
      await git(cloneA, ["checkout", mainHead]);
      assert.equal((await introspect(cloneA)).branch, null);

      const { status } = await switchBranch(cloneA, "main");

      assert.equal(status.branch, "main");
      assert.equal(status.head, mainHead.slice(0, 12));
      assert.equal(await headOf(cloneA), mainHead);
    });
  });

  it("(g) switching to the current branch is a no-op success", async () => {
    await withBranchRig(async ({ cloneA }) => {
      const before = await headOf(cloneA);

      const { status } = await switchBranch(cloneA, "main");

      assert.equal(status.branch, "main");
      assert.equal(status.head, before.slice(0, 12));
      assert.equal(await headOf(cloneA), before);
    });
  });

  it("(h) refuses while an operation is in progress", async () => {
    await withBranchRig(async ({ cloneA }) => {
      const before = await headOf(cloneA);
      await fs.promises.mkdir(path.join(cloneA, ".git", "rebase-merge"));

      await assert.rejects(switchBranch(cloneA, "feature-x"), (err) => {
        assert.equal(err.code, "in-progress");
        assert.equal(err.stderr, undefined);
        return true;
      });
      assert.equal(await headOf(cloneA), before);
    });
  });

  it("maps an untracked-collision checkout failure to switch-failed", async () => {
    await withBranchRig(async ({ cloneA }) => {
      const before = await headOf(cloneA);
      // feature.txt is tracked on feature-x but untracked (and different)
      // here on main: git switch must refuse to overwrite it.
      await fs.promises.writeFile(
        path.join(cloneA, "feature.txt"),
        "untracked collision\n",
      );

      await assert.rejects(switchBranch(cloneA, "feature-x"), (err) => {
        assert.equal(err.code, "switch-failed");
        assert.equal(err.stderr, undefined);
        return true;
      });
      assert.equal(await headOf(cloneA), before);
      assert.equal((await introspect(cloneA)).branch, "main");
      assert.equal(
        await readText(cloneA, "feature.txt"),
        "untracked collision\n",
      );
    });
  });
});

// --- Landing write-surface (P0) parser + integration checks ----------------

async function remoteSha(remote, ref) {
  return (await git(remote, ["rev-parse", ref])).trim();
}

async function assertRejectCode(promise, code) {
  await assert.rejects(promise, (err) => {
    assert.equal(err.code, code);
    assert.equal(err.stderr, undefined);
    return true;
  });
}

describe("landing parser helpers", () => {
  it("parseRemoteHeads strips refs/heads and skips malformed lines", () => {
    const shaA = "a".repeat(40);
    const shaB = "b".repeat(40);
    const text =
      `${shaA}\trefs/heads/main\n` +
      `${shaB}\trefs/tags/v1\n` +
      `bad\tabc\n` +
      `${shaB}\trefs/heads/agent/sam/topic\r\n` +
      `${shaA}\trefs/heads/agent/sam/topic\n`;
    assert.deepEqual(parseRemoteHeads(text), [
      { name: "main", sha: shaA },
      { name: "agent/sam/topic", sha: shaB },
    ]);
    assert.deepEqual(parseRemoteHeads(""), []);
    assert.deepEqual(parseRemoteHeads(null), []);
  });

  it("parseDiffNumstat handles counts, binary and malformed lines", () => {
    const out = parseDiffNumstat(
      "3\t1\tsrc/a.ts\n-\t-\timg.png\nbadline\n2\t0\tdir/b.ts\n",
    );
    assert.equal(out.fileCount, 3);
    assert.equal(out.filesCapped, false);
    assert.equal(out.insertions, 5);
    assert.equal(out.deletions, 1);
    assert.deepEqual(out.files[0], {
      path: "src/a.ts",
      insertions: 3,
      deletions: 1,
    });
    assert.deepEqual(out.files[1], {
      path: "img.png",
      insertions: null,
      deletions: null,
    });
    assert.equal(out.files[2].path, "dir/b.ts");
  });

  it("parseDiffNumstat caps the file list at 100 and reports overflow", () => {
    const text = Array.from(
      { length: 105 },
      (_, i) => `1\t0\tfile-${i}.txt`,
    ).join("\n");
    const out = parseDiffNumstat(text);
    assert.equal(out.fileCount, 105);
    assert.equal(out.files.length, 100);
    assert.equal(out.filesCapped, true);
  });

  it("parseCommitLog parses fields and caps at 50", () => {
    const sha = (i) => i.toString(16).padStart(40, "0");
    const lines = Array.from(
      { length: 55 },
      (_, i) => `${sha(i + 10)}\x1fsubject ${i}\x1fauthor ${i}\x1f${1000 + i}`,
    );
    const commits = parseCommitLog(lines.join("\n"));
    assert.equal(commits.length, 50);
    assert.deepEqual(commits[0], {
      sha: sha(10),
      subject: "subject 0",
      author: "author 0",
      ts: 1000,
    });
    assert.deepEqual(parseCommitLog(""), []);
    assert.deepEqual(parseCommitLog("garbage"), []);
  });

  it("parseMergeTreeOutput separates tree and conflict paths", () => {
    const tree = "c".repeat(40);
    assert.deepEqual(parseMergeTreeOutput(`${tree}\n`, 0), {
      clean: true,
      conflicts: [],
      tree,
    });
    assert.deepEqual(
      parseMergeTreeOutput(`${tree}\0a.txt\0b/c.txt\0a.txt\0`, 1),
      { clean: false, conflicts: ["a.txt", "b/c.txt"], tree },
    );
  });

  it("runner source has no force-push or hard-reset argv tokens", () => {
    // gitRunner.cjs and, once it exists, the electron/git/ folder behind it.
    const folder = path.join(__dirname, "git");
    const parts = fs.existsSync(folder) ? fs.readdirSync(folder) : [];
    const src = [
      path.join(__dirname, "gitRunner.cjs"),
      ...parts
        .filter((name) => name.endsWith(".cjs") && !name.endsWith(".check.cjs"))
        .map((name) => path.join(folder, name)),
    ]
      .map((file) => fs.readFileSync(file, "utf8"))
      .join("\n");
    // An empty or wrong scan must not pass.
    assert.match(src, /"push"/);
    assert.match(src, /"worktree"/);
    assert.equal(src.includes("--force-with-lease"), false);
    assert.equal(src.includes("--no-verify"), false);
    assert.equal(/["']reset["']\s*,\s*["']--hard["']/.test(src), false);
  });
});

describe("landing remote ops integration (temp bare remote)", () => {
  it("listRemoteBranches and fetchRef resolve explicit remote refs", async () => {
    await withRig({ "file1.txt": "one\n" }, async (rig) => {
      const { root, remote, cloneA, cloneB } = rig;
      const mainSha = await headOf(cloneA);
      await git(cloneA, ["switch", "-c", "agent/sam/topic"]);
      await fs.promises.writeFile(
        path.join(cloneA, "topic.txt"),
        "topic\n",
      );
      await commitAll(cloneA, "topic commit");
      const topicHead = await headOf(cloneA);
      const pushed = await pushTopic(cloneA, "origin", "agent/sam/topic");
      assert.deepEqual(pushed, {
        remote: "origin",
        topic: "agent/sam/topic",
        head: topicHead,
      });
      assert.equal(await remoteSha(remote, "refs/heads/agent/sam/topic"), topicHead);

      const branches = await listRemoteBranches(cloneB);
      const byName = new Map(branches.map((b) => [b.name, b.sha]));
      assert.equal(byName.get("main"), mainSha);
      assert.equal(byName.get("agent/sam/topic"), topicHead);

      const fetched = await fetchRef(cloneB, "origin", "agent/sam/topic");
      assert.deepEqual(fetched, {
        remote: "origin",
        branch: "agent/sam/topic",
        ref: "refs/remotes/origin/agent/sam/topic",
        sha: topicHead,
      });
      assert.equal(
        await revParseExists(cloneB, "refs/remotes/origin/agent/sam/topic"),
        true,
      );

      await assertRejectCode(
        fetchRef(cloneB, "https://evil.example/repo", "main"),
        "invalid-remote",
      );
      await assertRejectCode(
        fetchRef(cloneB, "nope", "main"),
        "invalid-remote",
      );
      await assertRejectCode(
        fetchRef(cloneB, "origin", "../evil"),
        "invalid-branch",
      );
      await assertRejectCode(
        fetchRef(cloneB, "origin", "-x"),
        "invalid-branch",
      );
      await assertRejectCode(
        fetchRef(cloneB, "origin", "no-such-branch"),
        "ref-not-found",
      );
      await assertRejectCode(
        listRemoteBranches(cloneB, "nope"),
        "invalid-remote",
      );
      await assertRejectCode(listRemoteBranches(root), "not-a-repo");
    });
  });

  it("pushTopic pushes topics, refuses trunk, and rejects non-fast-forward", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ remote, cloneA, cloneB }) => {
      await git(cloneA, ["switch", "-c", "topic1"]);
      await fs.promises.writeFile(path.join(cloneA, "a.txt"), "A\n");
      await commitAll(cloneA, "topic A");
      const headA = await headOf(cloneA);
      await pushTopic(cloneA, "origin", "topic1");
      assert.equal(await remoteSha(remote, "refs/heads/topic1"), headA);

      await assertRejectCode(
        pushTopic(cloneA, "origin", "main"),
        "trunk-protected",
      );
      await assertRejectCode(
        pushTopic(cloneA, "origin", "master"),
        "trunk-protected",
      );
      await assertRejectCode(
        pushTopic(cloneA, "origin", "../evil"),
        "invalid-branch",
      );
      await assertRejectCode(
        pushTopic(cloneA, "origin", "no-local-branch"),
        "invalid-branch",
      );

      // cloneB branches divergently from main with the same topic name.
      await git(cloneB, ["switch", "-c", "topic1"]);
      await fs.promises.writeFile(path.join(cloneB, "b.txt"), "B\n");
      await commitAll(cloneB, "topic B");
      await assertRejectCode(
        pushTopic(cloneB, "origin", "topic1"),
        "non-fast-forward",
      );
      assert.equal(await remoteSha(remote, "refs/heads/topic1"), headA);
    });
  });

  it("landTopic fast-forwards remote trunk, checks expectedHead, is idempotent", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ remote, cloneA }) => {
      const seedMain = await remoteSha(remote, "refs/heads/main");
      await git(cloneA, ["switch", "-c", "topic1"]);
      await fs.promises.writeFile(path.join(cloneA, "t.txt"), "T\n");
      await commitAll(cloneA, "topic");
      const topicHead = await headOf(cloneA);
      await pushTopic(cloneA, "origin", "topic1");

      await assertRejectCode(
        landTopic(cloneA, "origin", "topic1", "main", "0".repeat(40)),
        "head-mismatch",
      );
      await assertRejectCode(
        landTopic(cloneA, "origin", "topic1", "main", "not-a-sha"),
        "invalid-ref",
      );
      assert.equal(await remoteSha(remote, "refs/heads/main"), seedMain);

      const landed = await landTopic(
        cloneA,
        "origin",
        "topic1",
        "main",
        topicHead,
      );
      assert.equal(landed.ok, true);
      assert.equal(landed.trunk, "main");
      assert.equal(landed.landedSha, topicHead);
      assert.equal(landed.previousTrunkSha, seedMain);
      assert.equal(await remoteSha(remote, "refs/heads/main"), topicHead);
      // No local checkout/switch of the landing clone.
      assert.equal((await introspect(cloneA)).branch, "topic1");

      const again = await landTopic(cloneA, "origin", "topic1", "main", topicHead);
      assert.equal(again.ok, true);
      assert.equal(again.alreadyLanded, true);
      assert.equal(again.landedSha, topicHead);
      assert.equal(await remoteSha(remote, "refs/heads/main"), topicHead);

      await assertRejectCode(
        landTopic(cloneA, "origin", "main", "main"),
        "trunk-protected",
      );
      await assertRejectCode(
        landTopic(cloneA, "origin", "missing-topic", "main"),
        "ref-not-found",
      );
    });
  });

  it("landTopic refuses a stale topic when trunk moved (land-behind)", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ remote, cloneA, cloneB }) => {
      await git(cloneA, ["switch", "-c", "topic1"]);
      await fs.promises.writeFile(path.join(cloneA, "t.txt"), "T\n");
      await commitAll(cloneA, "topic");
      const topicHead = await headOf(cloneA);
      await pushTopic(cloneA, "origin", "topic1");

      await fs.promises.writeFile(path.join(cloneB, "m.txt"), "M\n");
      await commitAll(cloneB, "trunk moved");
      await git(cloneB, ["push", "origin", "main"]);
      const movedMain = await headOf(cloneB);

      await assertRejectCode(
        landTopic(cloneA, "origin", "topic1", "main", topicHead),
        "land-behind",
      );
      assert.equal(await remoteSha(remote, "refs/heads/main"), movedMain);
    });
  });

  it("deleteRemoteBranch deletes only merged topics and never trunk", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ remote, cloneA }) => {
      await git(cloneA, ["switch", "-c", "topic1"]);
      await fs.promises.writeFile(path.join(cloneA, "t.txt"), "T\n");
      await commitAll(cloneA, "topic");
      const topicHead = await headOf(cloneA);
      await pushTopic(cloneA, "origin", "topic1");

      await assertRejectCode(
        deleteRemoteBranch(cloneA, "origin", "topic1"),
        "not-merged",
      );
      assert.equal(await remoteSha(remote, "refs/heads/topic1"), topicHead);
      await assertRejectCode(
        deleteRemoteBranch(cloneA, "origin", "main"),
        "trunk-protected",
      );
      await assertRejectCode(
        deleteRemoteBranch(cloneA, "origin", "master"),
        "trunk-protected",
      );

      await landTopic(cloneA, "origin", "topic1", "main", topicHead);
      const deleted = await deleteRemoteBranch(cloneA, "origin", "topic1");
      assert.equal(deleted.remote, "origin");
      assert.equal(deleted.topic, "topic1");
      assert.equal(deleted.trunk, "main");
      assert.equal(deleted.deletedSha, topicHead);
      await assert.rejects(
        git(remote, ["rev-parse", "--verify", "refs/heads/topic1"]),
      );
      const branches = await listRemoteBranches(cloneA);
      assert.equal(branches.some((b) => b.name === "topic1"), false);
    });
  });

  it("revParseExists and isAncestor helpers", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      const mainSha = await headOf(cloneA);
      assert.equal(await revParseExists(cloneA, "HEAD"), true);
      assert.equal(await revParseExists(cloneA, "nope"), false);
      assert.equal(await revParseExists(cloneA, "--help"), false);
      await git(cloneA, ["switch", "-c", "topic1"]);
      await fs.promises.writeFile(path.join(cloneA, "t.txt"), "T\n");
      await commitAll(cloneA, "topic");
      const topicSha = await headOf(cloneA);
      assert.equal(await isAncestor(cloneA, mainSha, topicSha), true);
      assert.equal(await isAncestor(cloneA, topicSha, mainSha), false);
      assert.equal(await isAncestor(cloneA, mainSha, mainSha), true);
      await assertRejectCode(isAncestor(cloneA, "nope", "HEAD"), "invalid-ref");
    });
  });
});

describe("landing diff/verify/worktree integration (temp repos)", () => {
  it("diffStat and commitRange summarize base...head", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      const mainSha = await headOf(cloneA);
      await git(cloneA, ["switch", "-c", "topic1"]);
      await fs.promises.writeFile(
        path.join(cloneA, "file1.txt"),
        "one\ntwo\n",
      );
      await fs.promises.writeFile(path.join(cloneA, "file2.txt"), "new\n");
      await commitAll(cloneA, "topic commit 1");
      await fs.promises.writeFile(
        path.join(cloneA, "file2.txt"),
        "new\nmore\n",
      );
      await commitAll(cloneA, "topic commit 2");
      const head = await headOf(cloneA);

      const stat = await diffStat(cloneA, "main", "topic1");
      assert.equal(stat.base, mainSha);
      assert.equal(stat.head, head);
      assert.equal(stat.fileCount, 2);
      assert.equal(stat.filesCapped, false);
      assert.deepEqual(
        stat.files.map((f) => f.path).sort(),
        ["file1.txt", "file2.txt"],
      );
      assert.equal(stat.insertions, 3);
      assert.equal(stat.deletions, 0);
      assert.match(stat.summary, /2 files changed/);

      const commits = await commitRange(cloneA, "main", "topic1");
      assert.equal(commits.length, 2);
      assert.equal(commits[0].sha, head);
      assert.equal(commits[0].subject, "topic commit 2");
      assert.equal(commits[0].author, "T");
      assert.equal(typeof commits[0].ts, "number");
      assert.equal(commits[1].subject, "topic commit 1");
      assert.deepEqual(await commitRange(cloneA, "main", "main"), []);

      await assertRejectCode(
        diffStat(cloneA, "--output=/tmp/x", "HEAD"),
        "invalid-ref",
      );
      await assertRejectCode(
        commitRange(cloneA, "main", "missing-ref"),
        "invalid-ref",
      );
    });
  });

  it("mergeTreeCheck reports clean and conflicting merges without touching files", async () => {
    await withRig({ "file1.txt": "base\n" }, async ({ cloneA }) => {
      await git(cloneA, ["switch", "-c", "conflict-topic"]);
      await fs.promises.writeFile(
        path.join(cloneA, "file1.txt"),
        "topic version\n",
      );
      await commitAll(cloneA, "topic edit");

      await git(cloneA, ["switch", "main"]);
      await fs.promises.writeFile(
        path.join(cloneA, "file1.txt"),
        "main version\n",
      );
      await commitAll(cloneA, "main edit");
      const mainHead = await headOf(cloneA);

      const conflicting = await mergeTreeCheck(
        cloneA,
        "conflict-topic",
        "main",
      );
      assert.equal(conflicting.clean, false);
      assert.deepEqual(conflicting.conflicts, ["file1.txt"]);
      assert.match(conflicting.tree, /^[0-9a-f]{40,64}$/);
      assert.equal(await headOf(cloneA), mainHead);
      assert.equal(await readText(cloneA, "file1.txt"), "main version\n");
      assert.equal(await detectInProgress(cloneA), false);

      // Clean case: topic edits a different file than main.
      await git(cloneA, ["switch", "-c", "clean-topic", "main"]);
      await fs.promises.writeFile(path.join(cloneA, "clean.txt"), "clean\n");
      await commitAll(cloneA, "clean edit");
      await git(cloneA, ["switch", "main"]);
      const clean = await mergeTreeCheck(cloneA, "clean-topic", "main");
      assert.equal(clean.clean, true);
      assert.deepEqual(clean.conflicts, []);
      assert.match(clean.tree, /^[0-9a-f]{40,64}$/);
      assert.equal(await headOf(cloneA), mainHead);
      assert.equal(await readText(cloneA, "file1.txt"), "main version\n");
      await assert.rejects(fs.promises.access(path.join(cloneA, "clean.txt")));

      await assertRejectCode(
        mergeTreeCheck(cloneA, "--flag", "main"),
        "invalid-ref",
      );
    });
  });

  it("runVerify reports success, failure, timeout, truncation and guards", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ root, cloneA }) => {
      const okRun = await runVerify(cloneA, [
        process.execPath,
        "-e",
        "console.log('verify-ok')",
      ]);
      assert.equal(okRun.ok, true);
      assert.equal(okRun.exitCode, 0);
      assert.equal(okRun.timedOut, false);
      assert.equal(typeof okRun.durationMs, "number");
      assert.match(okRun.output, /verify-ok/);
      assert.equal(okRun.truncated, false);

      const failRun = await runVerify(cloneA, [
        process.execPath,
        "-e",
        "process.stderr.write('boom'); process.exit(3)",
      ]);
      assert.equal(failRun.ok, false);
      assert.equal(failRun.exitCode, 3);
      assert.equal(failRun.timedOut, false);
      assert.match(failRun.output, /boom/);

      const timeoutRun = await runVerify(
        cloneA,
        [process.execPath, "-e", "setTimeout(() => {}, 10000)"],
        150,
      );
      assert.equal(timeoutRun.ok, false);
      assert.equal(timeoutRun.timedOut, true);
      assert.equal(timeoutRun.exitCode, null);

      const longRun = await runVerify(cloneA, [
        process.execPath,
        "-e",
        "process.stdout.write('x'.repeat(10000))",
      ]);
      assert.equal(longRun.ok, true);
      assert.equal(longRun.truncated, true);
      assert.equal(longRun.output.length, 4000);
      assert.equal(/^x+$/.test(longRun.output), true);

      await assertRejectCode(runVerify(cloneA, []), "invalid-argv");
      await assertRejectCode(
        runVerify(cloneA, [process.execPath, "a".repeat(300)]),
        "invalid-argv",
      );
      await assertRejectCode(
        runVerify(
          cloneA,
          Array.from({ length: 17 }, () => "arg"),
        ),
        "invalid-argv",
      );
      await assertRejectCode(
        runVerify(cloneA, [process.execPath, "-e", "x\n"]),
        "invalid-argv",
      );
      await assertRejectCode(
        runVerify(root, [process.execPath, "-e", "process.exit(0)"]),
        "not-a-repo",
      );
    });
  });

  it("createScratchWorktree/removeScratchWorktree stay under tmp and clean up", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      const head = await headOf(cloneA);
      const scratch = await createScratchWorktree(cloneA, "verify");
      let scratchNorm = scratch.path.replace(/\\/g, "/").toLowerCase();
      try {
        assert.equal(scratch.head, head);
        const tmpReal = await fs.promises.realpath(os.tmpdir());
        const scratchReal = await fs.promises.realpath(scratch.path);
        scratchNorm = scratchReal.replace(/\\/g, "/").toLowerCase();
        assert.equal(
          path.basename(scratch.path).startsWith("crew-land-verify-"),
          true,
        );
        const relToTmp = path.relative(tmpReal, scratchReal);
        assert.equal(
          relToTmp.startsWith("..") || path.isAbsolute(relToTmp),
          false,
        );
        await fs.promises.access(path.join(scratch.path, "file1.txt"));
        const listed = await git(cloneA, ["worktree", "list", "--porcelain"]);
        const listedNorm = listed.replace(/\\/g, "/").toLowerCase();
        assert.equal(listedNorm.includes(scratchNorm), true);
      } finally {
        const removed = await removeScratchWorktree(cloneA, scratch.path);
        assert.equal(removed.removed, true);
      }
      await assert.rejects(fs.promises.access(scratch.path));
      const listedAfter = await git(cloneA, ["worktree", "list", "--porcelain"]);
      const listedAfterNorm = listedAfter.replace(/\\/g, "/").toLowerCase();
      assert.equal(listedAfterNorm.includes(scratchNorm), false);

      await assertRejectCode(
        createScratchWorktree(cloneA, "../evil"),
        "invalid-scratch-name",
      );
      await assertRejectCode(
        removeScratchWorktree(cloneA, path.join(os.tmpdir(), "not-crew-land")),
        "invalid-scratch-path",
      );
      await assertRejectCode(
        removeScratchWorktree(cloneA, cloneA),
        "invalid-scratch-path",
      );
    });
  });
});

describe("agent collaboration git integration (temp bare remote)", () => {
  it("commitAll stages all changes and returns head/subject/files", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      await fs.promises.writeFile(
        path.join(cloneA, "file1.txt"),
        "one\ntwo\n",
      );
      await fs.promises.writeFile(path.join(cloneA, "new.txt"), "new\n");

      const result = await runnerCommitAll(cloneA, "agent: update files");

      assert.equal(result.clean, false);
      assert.equal(result.subject, "agent: update files");
      assert.equal(result.files, 2);
      const head = await headOf(cloneA);
      assert.equal(result.head, head.slice(0, 12));
      assert.equal(
        (await git(cloneA, ["log", "-1", "--pretty=%s"])).trim(),
        "agent: update files",
      );
      assert.equal(
        (await git(cloneA, ["status", "--porcelain"])).trim(),
        "",
      );
    });
  });

  it("commitAll returns clean on a clean repo", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      const head = await headOf(cloneA);
      const result = await runnerCommitAll(cloneA, "nothing changed");
      assert.deepEqual(result, {
        clean: true,
        head: head.slice(0, 12),
        subject: "",
        files: 0,
        skipped: 0,
      });
    });
  });

  it("commitAll falls back to CrewCrows Agent identity without user config", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ root, cloneA }) => {
      const emptyConfig = path.join(root, "empty.gitconfig");
      await fs.promises.writeFile(emptyConfig, "");
      await fs.promises.writeFile(path.join(cloneA, "no-config.txt"), "x\n");
      const keys = [
        "GIT_AUTHOR_NAME",
        "GIT_AUTHOR_EMAIL",
        "GIT_COMMITTER_NAME",
        "GIT_COMMITTER_EMAIL",
        "GIT_CONFIG_GLOBAL",
        "GIT_CONFIG_NOSYSTEM",
      ];
      const saved = Object.fromEntries(
        keys.map((key) => [key, process.env[key]]),
      );
      try {
        delete process.env.GIT_AUTHOR_NAME;
        delete process.env.GIT_AUTHOR_EMAIL;
        delete process.env.GIT_COMMITTER_NAME;
        delete process.env.GIT_COMMITTER_EMAIL;
        process.env.GIT_CONFIG_GLOBAL = emptyConfig;
        process.env.GIT_CONFIG_NOSYSTEM = "1";

        const result = await runnerCommitAll(cloneA, "fallback identity");

        assert.equal(result.clean, false);
        assert.equal(
          (await git(cloneA, ["log", "-1", "--pretty=%an%x09%ae"])).trim(),
          "CrewCrows Agent\tcrewagent@localhost",
        );
      } finally {
        for (const key of keys) {
          if (saved[key] === undefined) delete process.env[key];
          else process.env[key] = saved[key];
        }
      }
    });
  });

  it("commitAll rejects invalid messages and in-progress repos", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      for (const bad of [
        "",
        "   \n\t",
        "x".repeat(2001),
        "bad\0msg",
        null,
        42,
      ]) {
        await assertRejectCode(
          runnerCommitAll(cloneA, bad),
          "invalid-commit-message",
        );
      }
      const before = await headOf(cloneA);
      await fs.promises.mkdir(path.join(cloneA, ".git", "rebase-merge"));
      await fs.promises.writeFile(
        path.join(cloneA, "during.txt"),
        "blocked\n",
      );
      await assertRejectCode(runnerCommitAll(cloneA, "blocked"), "in-progress");
      assert.equal(await headOf(cloneA), before);
    });
  });

  it("pushCurrentBranch pushes non-trunk branches and refuses protected main", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ remote, cloneA }) => {
      const mainBefore = await remoteSha(remote, "refs/heads/main");
      await assertRejectCode(pushCurrentBranch(cloneA), "trunk-protected");

      await git(cloneA, ["switch", "-c", "agent/sam/topic"]);
      await fs.promises.writeFile(path.join(cloneA, "topic.txt"), "topic\n");
      await commitAll(cloneA, "topic work");
      const head = await headOf(cloneA);

      const pushed = await pushCurrentBranch(cloneA);

      assert.equal(pushed.remote, "origin");
      assert.equal(pushed.branch, "agent/sam/topic");
      assert.equal(pushed.head, head);
      assert.equal(
        await remoteSha(remote, "refs/heads/agent/sam/topic"),
        head,
      );
      assert.equal(await remoteSha(remote, "refs/heads/main"), mainBefore);
      assert.equal(
        (
          await git(cloneA, [
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
          ])
        ).trim(),
        "origin/agent/sam/topic",
      );

      await git(cloneA, ["checkout", "--detach", head]);
      await assertRejectCode(pushCurrentBranch(cloneA), "detached");
    });
  });

  it("pullCurrentBranch fast-forwards with upstream and fetches branches without one", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA, cloneB }) => {
      // Branch with an upstream (main): cloneB pushes, cloneA pulls.
      await fs.promises.writeFile(path.join(cloneB, "from-b.txt"), "b\n");
      await commitAll(cloneB, "remote main change");
      await git(cloneB, ["push", "origin", "main"]);
      const remoteMain = await headOf(cloneB);

      const pulledMain = await pullCurrentBranch(cloneA);

      assert.equal(pulledMain.outcome, "ff");
      assert.equal(await headOf(cloneA), remoteMain);
      assert.equal(pulledMain.status.head, remoteMain.slice(0, 12));
      assert.equal(await readText(cloneA, "from-b.txt"), "b\n");

      // Branch without upstream: fetch same-named remote branch + set upstream.
      await git(cloneB, ["switch", "-c", "agent/no-upstream"]);
      await fs.promises.writeFile(
        path.join(cloneB, "feature.txt"),
        "feature\n",
      );
      await commitAll(cloneB, "feature branch change");
      const featureHead = await headOf(cloneB);
      await git(cloneB, ["push", "origin", "agent/no-upstream"]);

      await git(cloneA, ["switch", "-c", "agent/no-upstream"]);
      const pulledFeature = await pullCurrentBranch(cloneA);

      assert.equal(pulledFeature.outcome, "ff");
      assert.equal(await headOf(cloneA), featureHead);
      assert.equal(pulledFeature.status.branch, "agent/no-upstream");
      assert.equal(await readText(cloneA, "feature.txt"), "feature\n");
      assert.equal(
        (
          await git(cloneA, [
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
          ])
        ).trim(),
        "origin/agent/no-upstream",
      );

      await git(cloneA, ["checkout", "--detach", featureHead]);
      await assertRejectCode(pullCurrentBranch(cloneA), "detached");
    });
  });

  it("recentCommits returns newest first and handles an empty repo", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      await fs.promises.writeFile(path.join(cloneA, "file2.txt"), "two\n");
      await commitAll(cloneA, "second commit");
      const second = await headOf(cloneA);

      const commits = await recentCommits(cloneA, 10);

      assert.equal(commits.length, 2);
      assert.equal(commits[0].subject, "second commit");
      assert.equal(second.startsWith(commits[0].sha), true);
      assert.equal(commits[0].author, "T");
      assert.match(commits[0].date, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(commits[1].subject, "seed");
      assert.equal((await recentCommits(cloneA, 1)).length, 1);
      assert.equal((await recentCommits(cloneA, 0)).length, 1);
      assert.equal((await recentCommits(cloneA, 100)).length, 2);

      const emptyRoot = await fs.promises.mkdtemp(
        path.join(os.tmpdir(), "gitrunner-empty-"),
      );
      try {
        await git(emptyRoot, ["init", "-b", "main"]);
        assert.deepEqual(await recentCommits(emptyRoot), []);
      } finally {
        await fs.promises.rm(emptyRoot, { recursive: true, force: true });
      }
    });
  });

  it("createOrSwitchBranch creates/switches and tracks existing origin branch", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA, cloneB }) => {
      const created = await createOrSwitchBranch(cloneA, "feature/new");
      assert.equal(created.created, true);
      assert.equal(created.branch, "feature/new");
      assert.equal(created.status.branch, "feature/new");
      assert.equal((await introspect(cloneA)).branch, "feature/new");

      const switched = await createOrSwitchBranch(cloneA, "main");
      assert.equal(switched.created, false);
      assert.equal(switched.branch, "main");
      assert.equal(switched.status.branch, "main");

      await git(cloneB, ["switch", "-c", "agent/remote-tracked"]);
      await fs.promises.writeFile(path.join(cloneB, "remote.txt"), "remote\n");
      await commitAll(cloneB, "remote branch commit");
      await git(cloneB, ["push", "origin", "agent/remote-tracked"]);
      await fetchRef(cloneA, "origin", "agent/remote-tracked");

      const tracked = await createOrSwitchBranch(
        cloneA,
        "agent/remote-tracked",
      );
      assert.equal(tracked.created, true);
      assert.equal(tracked.branch, "agent/remote-tracked");
      assert.equal(tracked.status.branch, "agent/remote-tracked");
      assert.equal(
        (
          await git(cloneA, [
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
          ])
        ).trim(),
        "origin/agent/remote-tracked",
      );
    });
  });

  it("createOrSwitchBranch rejects invalid names and new protected trunks", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      for (const bad of [
        "",
        "../evil",
        "-x",
        "a..b",
        "foo/",
        "foo.",
        "HEAD",
        "refs/heads/main",
        "has space",
        null,
        42,
      ]) {
        await assertRejectCode(
          createOrSwitchBranch(cloneA, bad),
          "invalid-branch",
        );
      }
      assert.equal((await introspect(cloneA)).branch, "main");
    });

    const root = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), "gitrunner-trunk-"),
    );
    try {
      const repo = path.join(root, "repo");
      await git(root, ["init", "-b", "develop", repo]);
      await fs.promises.writeFile(path.join(repo, "seed.txt"), "seed\n");
      await commitAll(repo, "seed");
      await assertRejectCode(
        createOrSwitchBranch(repo, "main"),
        "trunk-protected",
      );
      await assertRejectCode(
        createOrSwitchBranch(repo, "master"),
        "trunk-protected",
      );
      assert.equal((await introspect(repo)).branch, "develop");
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  });
});

describe("commitPaths (single-file chat image pushes)", () => {
  it("commits only the selected path and leaves unrelated changes untouched", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      await fs.promises.writeFile(
        path.join(cloneA, "unrelated.txt"),
        "leave me dirty\n",
      );
      await fs.promises.mkdir(path.join(cloneA, ".crewcrows", "images"), {
        recursive: true,
      });
      await fs.promises.writeFile(
        path.join(cloneA, ".crewcrows", "images", "logo.webp"),
        Buffer.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]),
      );
      const result = await commitPaths(
        cloneA,
        [".crewcrows/images/logo.webp"],
        "Add chat image logo.webp",
      );
      assert.equal(result.clean, false);
      assert.equal(result.files, 1);
      assert.equal(result.subject, "Add chat image logo.webp");
      const names = await git(cloneA, ["show", "--pretty=format:", "--name-only", "HEAD"]);
      assert.equal(names.trim(), ".crewcrows/images/logo.webp");
      const status = await git(cloneA, ["status", "--porcelain=v1"]);
      assert.match(status, /\?\? unrelated\.txt/);
      const again = await commitPaths(
        cloneA,
        [".crewcrows/images/logo.webp"],
        "Add chat image logo.webp",
      );
      assert.equal(again.clean, true);
      await assertRejectCode(
        commitPaths(cloneA, ["../escape.txt"], "bad"),
        "invalid-commit-paths",
      );
      await assertRejectCode(
        commitPaths(cloneA, ["/abs.txt"], "bad"),
        "invalid-commit-paths",
      );
    });
  });

  const IMAGE = ".crewcrows/images/logo.webp";
  const writeImage = async (repo, text) => {
    await fs.promises.mkdir(path.join(repo, ".crewcrows", "images"), {
      recursive: true,
    });
    await fs.promises.writeFile(path.join(repo, IMAGE), text);
  };
  const stageOwnWork = async (repo) => {
    await fs.promises.writeFile(path.join(repo, "secret.txt"), "staged\n");
    await fs.promises.writeFile(path.join(repo, "file1.txt"), "staged\n");
    await git(repo, ["add", "secret.txt", "file1.txt"]);
    await fs.promises.writeFile(path.join(repo, "file1.txt"), "newer\n");
  };

  it("never commits work the owner had already staged", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      await stageOwnWork(cloneA);
      const before = await git(cloneA, ["ls-files", "-s", "secret.txt", "file1.txt"]);
      await writeImage(cloneA, "image");
      const result = await commitPaths(cloneA, [IMAGE], "Add image");
      assert.equal(result.files, 1);
      const names = await git(cloneA, ["show", "--pretty=format:", "--name-only", "HEAD"]);
      assert.equal(names.trim(), IMAGE);
      assert.equal(
        await git(cloneA, ["ls-files", "-s", "secret.txt", "file1.txt"]),
        before,
      );
      // Only the owner's staged work is left, so this is a clean no-op.
      assert.equal((await commitPaths(cloneA, [IMAGE], "Again")).clean, true);
      assert.equal(await readText(cloneA, "file1.txt"), "newer\n");
    });
  });

  it("leaves the index as it was when the commit fails", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      await stageOwnWork(cloneA);
      // Signing fails, so git refuses the commit.
      await git(cloneA, ["config", "commit.gpgsign", "true"]);
      await git(cloneA, ["config", "gpg.program", "false"]);
      const head = await headOf(cloneA);
      await writeImage(cloneA, "first");
      // Once with the path untracked, once with an older version staged.
      for (const text of ["first", "second"]) {
        const before = await git(cloneA, ["ls-files", "-s"]);
        await writeImage(cloneA, text);
        await assertRejectCode(commitPaths(cloneA, [IMAGE], "x"), "commit-failed");
        assert.equal(await git(cloneA, ["ls-files", "-s"]), before);
        await git(cloneA, ["add", IMAGE]);
      }
      assert.equal(await headOf(cloneA), head);
    });
  });

  it("takes paths literally, never as patterns", async () => {
    await withRig({ "file1.txt": "one\n" }, async ({ cloneA }) => {
      await fs.promises.writeFile(path.join(cloneA, "other.txt"), "x\n");
      await assertRejectCode(commitPaths(cloneA, ["*.txt"], "x"), "commit-failed");
      assert.match(await git(cloneA, ["status", "--porcelain"]), /\?\? other\.txt/);
    });
  });
});
