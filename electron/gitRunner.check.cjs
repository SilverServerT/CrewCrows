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
  detectInProgress,
  decideSync,
  syncRepo,
  listBranches,
  switchBranch,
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

function git(cwd, args) {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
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
        await fs.promises.readFile(path.join(cloneA, "file2.txt"), "utf8"),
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
        await fs.promises.readFile(path.join(cloneA, "file1.txt"), "utf8"),
        /A local/,
      );
      assert.equal(
        await fs.promises.readFile(path.join(cloneA, "file2.txt"), "utf8"),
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
          await fs.promises.readFile(path.join(cloneA, "file1.txt"), "utf8"),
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
        await fs.promises.readFile(path.join(cloneA, "feature.txt"), "utf8"),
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
        await fs.promises.readFile(path.join(cloneA, "feature.txt"), "utf8"),
        "untracked collision\n",
      );
    });
  });
});
