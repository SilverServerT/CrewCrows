// Runs the build-room channels with stub git and build steps.
// mainRepoHandlers.check.cjs runs builds and image pushes on real repos.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const buildRoom = require("../buildRoom.cjs");
const gitRunner = require("../gitRunner.cjs");
const imagePush = require("../imagePush.cjs");
const { createProjectBinds } = require("../projectBinds.cjs");
const { repoKeyFor, repoCommandKey } = require("../repoApprovals.cjs");
const { registerBuildRoomIpc } = require("./buildRoom.cjs");

const base = fs.realpathSync.native(
  fs.mkdtempSync(path.join(os.tmpdir(), "crew-buildroom-")),
);
const repo = path.join(base, "repo");
fs.mkdirSync(path.join(repo, "dist"), { recursive: true });
const projects = createProjectBinds({ userDataDir: () => base });
projects.saveBinds({ "crew:room": repo });

const handlers = new Map();
const wrappers = {};
const collect = (wrapper) => (channel, handler) => {
  assert.ok(!handlers.has(channel), `${channel} registered twice`);
  handlers.set(channel, handler);
  wrappers[channel] = wrapper;
};
let approve;
let asked;
let guarded;
let startError;
let published;
registerBuildRoomIpc({
  ipcHandle: collect("ipcHandle"),
  ipcRepoChange: collect("ipcRepoChange"),
  confirmLocalCommandOnce: (...args) => {
    asked.push(args);
    return approve;
  },
  repoGuard: {
    runCommand: (key, fn) => {
      guarded.push(key);
      return fn();
    },
  },
  projects,
  hotload: {
    validHotSlug: (value) => (value === "topic" ? value : null),
    startHotSession: async (crewId, slug, dir) => {
      if (startError) throw startError;
      return { crewId, slug, dir, token: "private" };
    },
    persistHotDesignated: (...args) => published.push(args),
    publicHotSession: ({ slug }) => ({ slug }),
    hotFailure: (err, fallback) => ({ ok: false, error: err.message || fallback }),
  },
});
beforeEach(() => {
  approve = true;
  asked = [];
  guarded = [];
  startError = null;
  published = [];
});
after(() => fs.rmSync(base, { recursive: true, force: true }));

const call = (channel, ...args) => handlers.get(channel)({}, "crew", "room", ...args);

describe("build-room channels", () => {
  it("registers each one with the right wrapper", () => {
    assert.deepEqual(wrappers, {
      "project:agent-commit": "ipcRepoChange",
      "project:agent-push": "ipcHandle",
      "project:agent-pull": "ipcRepoChange",
      "project:agent-log": "ipcHandle",
      "project:agent-branch": "ipcRepoChange",
      "project:push-chat-image": "ipcRepoChange",
      "project:list-files": "ipcHandle",
      "project:read-file": "ipcHandle",
      "project:write-file": "ipcRepoChange",
      "project:run-build": "ipcHandle",
      "project:publish-build": "ipcHandle",
    });
  });

  it("refuses an unknown crew or room, and a room without a repo", async () => {
    for (const [channel, handler] of handlers) {
      for (const [crew, room] of [[null, "room"], ["crew", 7], ["crew", "other"]]) {
        const result = await handler({}, crew, room);
        assert.equal(result.ok, false, channel);
        assert.ok(result.error);
      }
    }
  });
});

describe("agent git steps", () => {
  it("run on the bound repo and pass the result on", async (t) => {
    for (const [channel, method, given, result] of [
      ["project:agent-commit", "commitAll", "msg", { clean: false, head: "h", subject: "s", files: 1, skipped: 0 }],
      ["project:agent-push", "pushCurrentBranch", undefined, { remote: "origin", branch: "b", head: "h" }],
      ["project:agent-pull", "pullCurrentBranch", undefined, { outcome: "ff", status: "s" }],
      ["project:agent-branch", "createOrSwitchBranch", "b", { branch: "b", created: true, status: "s" }],
    ]) {
      const step = t.mock.method(gitRunner, method, async () => result);
      assert.deepEqual(await call(channel, given), { ok: true, ...result });
      assert.deepEqual(
        step.mock.calls[0].arguments,
        given === undefined ? [repo] : [repo, given],
      );
    }
    const log = t.mock.method(gitRunner, "recentCommits", async () => ["c"]);
    assert.deepEqual(await call("project:agent-log", 5), { ok: true, commits: ["c"] });
    assert.deepEqual(log.mock.calls[0].arguments, [repo, 5]);
  });

  it("refuse a bad message or branch name without running git", async (t) => {
    t.mock.method(console, "error", () => {});
    const commit = t.mock.method(gitRunner, "commitAll", async () => ({}));
    const branch = t.mock.method(gitRunner, "createOrSwitchBranch", async () => ({}));
    const result = await call("project:agent-commit", { a: 1 });
    assert.equal(result.code, "invalid-commit-message");
    for (const name of [undefined, "", 7, "b".repeat(129)]) {
      assert.equal((await call("project:agent-branch", name)).code, "invalid-branch");
    }
    assert.equal(commit.mock.callCount() + branch.mock.callCount(), 0);
  });

  it("never pass git's own error text on", async (t) => {
    t.mock.method(console, "error", () => {});
    t.mock.method(gitRunner, "pushCurrentBranch", async () => {
      throw new Error("fatal: /secret/path");
    });
    assert.deepEqual(await call("project:agent-push"), {
      ok: false,
      code: "git-failed",
      error: gitRunner.messageForCode("git-failed", "Couldn't push this branch."),
    });
  });
});

describe("project:push-chat-image", () => {
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(24, 1),
  ]);
  const dataUrl = `data:image/png;base64,${png.toString("base64")}`;

  it("refuses anything that is not an image", async (t) => {
    const push = t.mock.method(imagePush, "pushChatImage", async () => ({}));
    for (const data of [undefined, "", "data:text/html;base64,AAAA"]) {
      assert.equal((await call("project:push-chat-image", data, "a.png")).code, "invalid-image");
    }
    assert.equal(push.mock.callCount(), 0);
  });

  it("gives the file a safe, bounded name", async (t) => {
    const push = t.mock.method(imagePush, "pushChatImage", async () => ({}));
    for (const name of ["../My Cat!.png", `${"x".repeat(100)}.png`, undefined]) {
      assert.equal((await call("project:push-chat-image", dataUrl, name)).ok, true);
      const [target, fileName, buf] = push.mock.calls.at(-1).arguments;
      assert.equal(target, repo);
      assert.match(fileName, /^[a-z0-9_][a-z0-9._-]{0,47}-[0-9a-f]{8}\.png$/);
      assert.deepEqual(buf, png);
    }
  });
});

describe("files", () => {
  it("replaces arguments that are not text", async (t) => {
    const seen = [];
    for (const method of ["listFiles", "readFile", "writeFile"]) {
      t.mock.method(buildRoom, method, (...args) => seen.push(args));
    }
    await call("project:list-files", 7);
    await call("project:read-file", null);
    await call("project:write-file", {}, 7);
    assert.deepEqual(seen, [[repo, ""], [repo, ""], [repo, "", null]]);
  });
});

describe("project:run-build", () => {
  const ARGV = ["npm", "run", "build"];

  it("asks under the repo guard, and a refusal runs nothing", async (t) => {
    const run = t.mock.method(buildRoom, "runBuild", async () => ({ ok: true }));
    approve = false;
    assert.deepEqual(await call("project:run-build", ARGV), {
      ok: false,
      code: "denied",
      error: "Command was not approved.",
    });
    assert.equal(run.mock.callCount(), 0);
    const key = repoKeyFor(repo);
    assert.deepEqual(guarded, [key]);
    assert.equal(asked[0][0], repoCommandKey("build", key, JSON.stringify(ARGV)));
    assert.equal(asked[0][2].full, true);
  });

  it("keeps the timeout between 5 seconds and 10 minutes", async (t) => {
    const run = t.mock.method(buildRoom, "runBuild", async () => ({ ok: true }));
    for (const [given, used] of [
      [undefined, 180000],
      ["9000", 180000],
      [-1, 180000],
      [Infinity, 180000],
      [1, 5000],
      [9000.7, 9000],
      [9e9, 600000],
    ]) {
      await call("project:run-build", ARGV, given);
      assert.deepEqual(run.mock.calls.at(-1).arguments, [repo, ARGV, { timeoutMs: used }]);
    }
  });

  it("leaves a malformed command to runBuild, which refuses it", async () => {
    for (const argv of [
      undefined,
      [],
      ["npm", 7],
      ["npm", ""],
      ["npm", "a\nb"],
      ["npm", "x".repeat(257)],
      Array(17).fill("npm"),
    ]) {
      assert.equal((await call("project:run-build", argv)).ok, false);
    }
    assert.equal(asked.length, 0);
  });
});

describe("project:publish-build", () => {
  it("serves and remembers the folder, showing only the public part", async () => {
    assert.deepEqual(await call("project:publish-build", "topic", "dist"), {
      ok: true,
      session: { slug: "topic" },
    });
    assert.deepEqual(published, [["crew", "topic", path.join(repo, "dist")]]);
  });

  it("remembers nothing for a bad topic, a bad folder or a failed start", async () => {
    for (const args of [["bad slug", "dist"], ["topic", "../"], ["topic", 7]]) {
      assert.equal((await call("project:publish-build", ...args)).ok, false);
    }
    startError = new Error("busy");
    assert.deepEqual(await call("project:publish-build", "topic", "dist"), {
      ok: false,
      error: "busy",
    });
    assert.deepEqual(published, []);
  });
});
