// Landing handlers with git and package copying replaced by stand-ins.
// mainRepoHandlers.check.cjs runs the same handlers against real repos.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it, before, beforeEach, after, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const gitRunner = require("../gitRunner.cjs");
const landingGateModule = require("../landingGate.cjs");
const verifyPackages = require("../verifyPackages.cjs");
const { createProjectBinds } = require("../projectBinds.cjs");
const { createRepoGuard, repoKeyFor } = require("../repoApprovals.cjs");
const { registerLandingIpc } = require("./landing.cjs");

const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const ARGV = ["npm", "test"];
const CHANNELS = [
  "project:remote-branches",
  "project:fetch-ref",
  "project:push-topic",
  "project:diff-stat",
  "project:commit-range",
  "project:merge-tree-check",
  "project:run-verify",
  "project:land",
  "project:delete-remote-branch",
];
const GIT_CALLS = [
  "listRemoteBranches",
  "fetchRef",
  "pushTopic",
  "diffStat",
  "commitRange",
  "mergeTreeCheck",
  "resolveCommit",
  "createScratchWorktree",
  "listDependencyFiles",
  "runVerify",
  "removeScratchWorktree",
  "landTopic",
  "deleteRemoteBranch",
];

let base;
let repo;
let handlers;
let wrappers;
let git; // [name, ...args] of every git call, in order
let answers; // git call name -> function that gives its result
let recorded;
let asked;
let allow;
let guard;
let restore;

/** Replaces a module function until the test ends. */
function replace(target, name, fn) {
  const original = target[name];
  target[name] = fn;
  restore.push(() => {
    target[name] = original;
  });
}

const call = (channel, ...args) =>
  handlers.get(channel)({}, "crew", "room", ...args);
const called = (name) => git.filter(([n]) => n === name);
const land = (head, proof) =>
  call("project:land", "origin", "topic", "main", head, proof);

before(() => {
  base = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "crew-landing-")),
  );
  repo = path.join(base, "repo");
  fs.mkdirSync(repo);
  fs.writeFileSync(
    path.join(base, "projectbinds.json"),
    JSON.stringify({ "crew:room": repo }),
  );
});
after(() => fs.rmSync(base, { recursive: true, force: true }));

beforeEach(() => {
  restore = [];
  git = [];
  recorded = [];
  asked = [];
  allow = () => true;
  answers = {
    resolveCommit: () => HEAD,
    createScratchWorktree: () => ({ path: path.join(base, "scratch") }),
    listDependencyFiles: () => ["package.json"],
    runVerify: () => ({
      ok: true,
      exitCode: 0,
      timedOut: false,
      durationMs: 1,
      output: "out",
      truncated: false,
    }),
  };
  for (const name of GIT_CALLS) {
    replace(gitRunner, name, async (...args) => {
      git.push([name, ...args]);
      return answers[name]?.(...args);
    });
  }
  replace(verifyPackages, "copyInstalledPackages", async () => ({
    copied: 0,
    reason: "missing",
  }));
  const createGate = landingGateModule.createLandingGate;
  replace(landingGateModule, "createLandingGate", () => {
    const gate = createGate();
    return {
      ...gate,
      recordVerify: (entry) => {
        recorded.push(entry);
        return gate.recordVerify(entry);
      },
    };
  });
  replace(console, "error", () => {});

  handlers = new Map();
  wrappers = new Map();
  const collect = (wrapper) => (channel, fn) => {
    assert.ok(!handlers.has(channel), `${channel} registered twice`);
    handlers.set(channel, fn);
    wrappers.set(channel, wrapper);
  };
  guard = createRepoGuard({ approver: { clearByPrefix: () => {} } });
  registerLandingIpc({
    ipcHandle: collect("ipcHandle"),
    ipcOn: collect("ipcOn"),
    ipcRepoChange: collect("ipcRepoChange"),
    projects: createProjectBinds({ userDataDir: () => base }),
    repoGuard: guard,
    confirmLocalCommandOnce: (key, detail, options) => {
      asked.push({ key, detail, options });
      return allow();
    },
  });
});
afterEach(() => {
  for (const undo of restore.reverse()) undo();
});

describe("landing registration", () => {
  it("registers every channel with ipcHandle", () => {
    assert.deepEqual(
      [...wrappers],
      CHANNELS.map((channel) => [channel, "ipcHandle"]),
    );
  });

  it("refuses unknown and unbound rooms before git or a question", async () => {
    for (const channel of CHANNELS) {
      const args = ["origin", "topic", "main", HEAD, "proof"];
      for (const [crew, room, code] of [
        ["", "room", "invalid-crew"],
        ["__proto__", "room", "invalid-crew"],
        ["crew", { a: 1 }, "invalid-channel"],
        ["crew", "elsewhere", "not-bound"],
      ]) {
        const result = await handlers.get(channel)({}, crew, room, ...args);
        assert.equal(result.ok, false);
        assert.equal(result.code, code, channel);
      }
    }
    assert.deepEqual(git, []);
    assert.deepEqual(asked, []);
  });
});

describe("landing git calls", () => {
  it("pass the bound path and the arguments in order", async () => {
    await call("project:remote-branches", "");
    await call("project:fetch-ref", "origin", "b");
    await call("project:push-topic", "origin", "t");
    await call("project:diff-stat", "x", "y");
    await call("project:commit-range", "x", "y");
    await call("project:merge-tree-check", "t", "main");
    await call("project:delete-remote-branch", "origin", "t", "");
    assert.deepEqual(git, [
      ["listRemoteBranches", repo, "origin"],
      ["fetchRef", repo, "origin", "b"],
      ["pushTopic", repo, "origin", "t"],
      ["diffStat", repo, "x", "y"],
      ["commitRange", repo, "x", "y"],
      ["mergeTreeCheck", repo, "t", "main"],
      ["deleteRemoteBranch", repo, "origin", "t", undefined],
    ]);
  });

  it("report a failure by code, without git's own text", async () => {
    answers.fetchRef = () => {
      throw new Error("secret stderr");
    };
    const result = await call("project:fetch-ref", "origin", "b");
    assert.equal(result.code, "git-failed");
    assert.doesNotMatch(result.error, /secret/);
  });
});

describe("project:run-verify", () => {
  it("runs nothing when the owner says no", async () => {
    allow = () => false;
    for (const ref of [undefined, "topic"]) {
      const result = await call("project:run-verify", ARGV, 5000, ref);
      assert.deepEqual(result, {
        ok: false,
        code: "denied",
        error: "Command was not approved.",
      });
    }
    assert.deepEqual(git, [["resolveCommit", repo, "topic"]]);
    assert.deepEqual(recorded, []);
  });

  it("binds the approval and the proof to repo, command and commit", async () => {
    const result = await call("project:run-verify", ARGV, 5000, "topic");
    const repoKey = repoKeyFor(repo);
    const argvKey = JSON.stringify(ARGV);
    assert.equal(asked[0].key, `verify:${repoKey}:${HEAD}:${argvKey}`);
    assert.deepEqual(recorded, [{ repoKey, head: HEAD, argvKey, passed: true }]);
    assert.ok(result.verifyProof);
    const scratch = path.join(base, "scratch");
    assert.deepEqual(called("createScratchWorktree"), [
      ["createScratchWorktree", repo, "verify", HEAD],
    ]);
    assert.deepEqual(called("runVerify"), [["runVerify", scratch, ARGV, 5000]]);
    assert.deepEqual(git.at(-1), ["removeScratchWorktree", repo, scratch]);
  });

  it("records no proof for a working tree run", async () => {
    const result = await call("project:run-verify", ARGV, 5000);
    assert.equal(result.passed, true);
    assert.equal("verifyProof" in result, false);
    assert.deepEqual(called("runVerify"), [["runVerify", repo, ARGV, 5000]]);
    assert.deepEqual(recorded, []);
  });

  it("records no proof for a failed, timed out or crashed run", async () => {
    const good = answers.runVerify();
    for (const bad of [{ ok: false }, { exitCode: 1 }, { timedOut: true }]) {
      answers.runVerify = () => ({ ...good, ...bad });
      const result = await call("project:run-verify", ARGV, 5000, HEAD);
      assert.equal(result.passed, false);
      assert.match(result.output, /^out\nCrewCrows: /, "says packages are missing");
    }
    answers.runVerify = () => {
      throw new Error("crashed");
    };
    assert.equal((await call("project:run-verify", ARGV, 5000, HEAD)).ok, false);
    assert.deepEqual(recorded, []);
    assert.equal(called("removeScratchWorktree").length, 4);
  });

  it("holds the repo from the question until the packages are copied", async () => {
    const change = guard.changesRepo(() => repo, () => "changed");
    const during = {};
    allow = () => {
      during.question = change();
      return true;
    };
    verifyPackages.copyInstalledPackages = async () => {
      during.copy = change();
      return { copied: 1, reason: "" };
    };
    const { runVerify } = answers;
    answers.runVerify = () => {
      during.run = change();
      return runVerify();
    };
    await call("project:run-verify", ARGV, 5000, HEAD);
    assert.equal((await during.question).code, "repo-busy");
    assert.equal((await during.copy).code, "repo-busy");
    assert.equal(await during.run, "changed");
  });
});

describe("project:land", () => {
  const verified = async () =>
    (await call("project:run-verify", ARGV, 5000, HEAD)).verifyProof;

  it("refuses without a proof for exactly this commit, without asking", async () => {
    const proof = await verified();
    asked.length = 0;
    for (const [head, given] of [
      [HEAD, undefined],
      [HEAD, { proof }],
      [HEAD, "0".repeat(36)],
      [OTHER, proof],
      [HEAD.slice(0, 12), proof],
      ["topic", proof],
      [undefined, proof],
    ]) {
      assert.equal((await land(head, given)).code, "verify-required");
    }
    assert.deepEqual(asked, []);
    assert.deepEqual(called("landTopic"), []);
  });

  it("refuses a proof after the room is bound to another repo", async () => {
    const proof = await verified();
    const other = path.join(base, "other");
    const binds = path.join(base, "projectbinds.json");
    const before = fs.readFileSync(binds);
    fs.mkdirSync(other);
    try {
      fs.writeFileSync(binds, JSON.stringify({ "crew:room": other }));
      assert.equal((await land(HEAD, proof)).code, "verify-required");
    } finally {
      fs.writeFileSync(binds, before);
    }
  });

  it("pushes nothing when the owner says no", async () => {
    const proof = await verified();
    allow = () => false;
    assert.deepEqual(await land(HEAD, proof), {
      ok: false,
      code: "denied",
      error: "Landing was not confirmed.",
    });
    assert.deepEqual(called("landTopic"), []);
  });

  it("shows one line per field and lands the verified commit", async () => {
    const proof = await verified();
    asked.length = 0;
    answers.landTopic = () => ({ landed: HEAD });
    const topic = `t\r\nHead: ${OTHER}${"x".repeat(300)}`;
    const result = await call("project:land", "origin", topic, "main", ` ${HEAD.toUpperCase()} `, proof);
    assert.deepEqual(result, { landed: HEAD, ok: true });
    const lines = asked[0].detail.split("\n");
    assert.equal(lines.length, 5);
    assert.equal(lines[1].length, "Topic: ".length + 200);
    assert.equal(lines[3], `Head: ${HEAD}`);
    assert.deepEqual(called("landTopic"), [
      ["landTopic", repo, "origin", topic, "main", HEAD.toUpperCase()],
    ]);
  });
});
