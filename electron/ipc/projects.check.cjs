// Runs the project channels with stub git steps and a throwaway profile.
// mainRepoHandlers.check.cjs runs clone, unbind and project:new on real repos.
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { describe, it, before, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const gitRunner = require("../gitRunner.cjs");
const projectSetup = require("../projectSetup.cjs");
const { createProjectBinds } = require("../projectBinds.cjs");

const userData = fs.mkdtempSync(path.join(os.tmpdir(), "crew-projects-"));
const projects = createProjectBinds({ userDataDir: () => userData });
const handlers = new Map();
const wrappers = {};
let picked = null;

before(() => {
  const load = Module._load;
  Module._load = function (request, ...rest) {
    if (request === "electron") return { app: { getPath: () => userData } };
    return load.call(this, request, ...rest);
  };
  try {
    const collect = (wrapper) => (channel, handler) => {
      assert.ok(!handlers.has(channel), `${channel} registered twice`);
      handlers.set(channel, handler);
      wrappers[channel] = wrapper;
    };
    require("./projects.cjs").registerProjectsIpc({
      ipcHandle: collect("ipcHandle"),
      ipcRepoChange: collect("ipcRepoChange"),
      pickDirectory: async () => picked,
      projects,
    });
  } finally {
    Module._load = load;
  }
});
beforeEach(() => {
  picked = null;
  projects.saveBinds({ "crew:room": "/bound" });
});
after(() => fs.rmSync(userData, { recursive: true, force: true }));

const call = (channel, ...args) => handlers.get(channel)({}, ...args);
const quiet = (t) => t.mock.method(console, "error", () => {});
const failing = (code) => async () => {
  throw Object.assign(new Error("fatal: /secret/path"), { code });
};

describe("project channels", () => {
  it("registers each one with the right wrapper", () => {
    assert.deepEqual(wrappers, {
      "project:pick": "ipcRepoChange",
      "project:clone-repo": "ipcRepoChange",
      "new-project:preview": "ipcHandle",
      "new-project:choose-base": "ipcHandle",
      "project:new": "ipcRepoChange",
      "project:status": "ipcHandle",
      "project:sync": "ipcRepoChange",
      "project:branches": "ipcHandle",
      "project:switch": "ipcRepoChange",
      "project:unbind": "ipcRepoChange",
    });
  });

  it("refuses an unknown crew or room", async () => {
    for (const channel of Object.keys(wrappers)) {
      if (!channel.startsWith("project:")) continue;
      for (const [crew, room] of [
        ["", "room"],
        ["__proto__", "room"],
        ["x".repeat(129), "room"],
        ["crew", 7],
        ["crew", "constructor"],
      ]) {
        const result = await call(channel, crew, room, "main");
        assert.equal(result.ok, false, `${channel} ${crew} ${room}`);
        assert.ok(result.error);
      }
    }
    assert.deepEqual(projects.loadBinds(), { "crew:room": "/bound" });
  });

  it("without a bound repo gives no status and refuses git steps", async () => {
    assert.deepEqual(await call("project:status", "crew", "other"), {
      ok: true,
      status: null,
    });
    for (const channel of ["project:sync", "project:branches", "project:switch"]) {
      assert.deepEqual(await call(channel, "crew", "other", "main"), {
        ok: false,
        error: "No local repo bound on this device.",
      });
    }
  });
});

describe("project:pick", () => {
  it("binds the room, or the crew when no room is given", async (t) => {
    t.mock.method(gitRunner, "introspect", async () => ({ branch: "main" }));
    picked = "/picked";
    for (const room of ["new-room", undefined]) {
      assert.deepEqual(await call("project:pick", "crew", room), {
        ok: true,
        status: { branch: "main" },
      });
    }
    assert.deepEqual(projects.loadBinds(), {
      "crew:room": "/bound",
      "crew:new-room": "/picked",
      crew: "/picked",
    });
  });

  it("binds nothing when cancelled or when the folder is no repo", async () => {
    assert.deepEqual(await call("project:pick", "crew", "room"), {
      ok: true,
      status: null,
    });
    picked = path.join(userData, "missing");
    assert.equal((await call("project:pick", "crew", "room")).ok, false);
    assert.deepEqual(projects.loadBinds(), { "crew:room": "/bound" });
  });
});

describe("project:clone-repo", () => {
  const URL = "https://example.invalid/repo.git";

  it("refuses a bad address before asking for a folder", async () => {
    picked = userData;
    const result = await call("project:clone-repo", "crew", "room", "file:///x");
    assert.deepEqual(result, {
      ok: false,
      code: "invalid-url",
      error: projectSetup.messageForCode("invalid-url"),
    });
  });

  it("can be cancelled", async () => {
    assert.deepEqual(await call("project:clone-repo", "crew", "room", URL), {
      ok: true,
      status: null,
      cancelled: true,
    });
  });

  it("cleans up and binds nothing when cloning or reading fails", async (t) => {
    quiet(t);
    const cleaned = t.mock.method(
      projectSetup,
      "safeRemovePartialClone",
      async () => {},
    );
    let cloned = { ok: false, code: "timeout" };
    t.mock.method(projectSetup, "runGitClone", async () => cloned);
    t.mock.method(gitRunner, "introspect", failing("git-missing"));
    picked = userData;
    const run = () => call("project:clone-repo", "crew", "room", URL);
    assert.equal((await run()).code, "timeout");
    cloned = { ok: true };
    assert.deepEqual(await run(), {
      ok: false,
      code: "unknown",
      error: projectSetup.messageForCode("unknown"),
    });
    assert.equal(cleaned.mock.callCount(), 2);
    assert.deepEqual(projects.loadBinds(), { "crew:room": "/bound" });
  });
});

describe("sync, branches and switch", () => {
  it("run on the bound repo", async (t) => {
    const sync = t.mock.method(gitRunner, "syncRepo", async () => ({
      outcome: "ff",
      status: "s",
    }));
    t.mock.method(gitRunner, "listBranches", async () => ["main"]);
    const move = t.mock.method(gitRunner, "switchBranch", async () => ({
      status: "s",
    }));
    assert.deepEqual(await call("project:sync", "crew", "room"), {
      ok: true,
      outcome: "ff",
      status: "s",
    });
    assert.deepEqual(await call("project:branches", "crew", "room"), {
      ok: true,
      branches: ["main"],
    });
    assert.deepEqual(await call("project:switch", "crew", "room", "topic"), {
      ok: true,
      status: "s",
    });
    assert.deepEqual(sync.mock.calls[0].arguments, ["/bound"]);
    assert.deepEqual(move.mock.calls[0].arguments, ["/bound", "topic"]);
  });

  it("answer with fixed texts, never git's own", async (t) => {
    const log = quiet(t);
    for (const [channel, method, fallback] of [
      ["project:sync", "syncRepo", "Sync failed — nothing was overwritten."],
      ["project:branches", "listBranches", "Couldn't list branches."],
      ["project:switch", "switchBranch", "Switching branches failed."],
    ]) {
      for (const [code, error] of [
        ["timeout", "git took too long to answer."],
        [undefined, fallback],
      ]) {
        t.mock.method(gitRunner, method, failing(code));
        assert.deepEqual(await call(channel, "crew", "room", "topic"), {
          ok: false,
          error,
        });
        assert.deepEqual(log.mock.calls.at(-1).arguments, [
          `[${channel}] ${code || "unknown"}`,
        ]);
      }
    }
  });

  it("refuses a missing or overlong branch name without running git", async (t) => {
    const move = t.mock.method(gitRunner, "switchBranch", async () => ({}));
    for (const branch of [undefined, "", 7, "b".repeat(129)]) {
      assert.deepEqual(await call("project:switch", "crew", "room", branch), {
        ok: false,
        error: "Invalid branch.",
      });
    }
    assert.equal(move.mock.callCount(), 0);
    const longest = await call("project:switch", "crew", "room", "b".repeat(128));
    assert.equal(longest.ok, true);
  });
});
