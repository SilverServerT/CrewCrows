// A build/verify approval must not outlive a change to the repo it was given for.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const gitRunner = require("./gitRunner.cjs");
const { createCommandApprover } = require("./commandApproval.cjs");
const {
  repoKeyFor,
  repoCommandKey,
  createRepoGuard,
} = require("./repoApprovals.cjs");

const BUILD = JSON.stringify(["npm", "run", "build"]);

let base;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crew-appr-")));
});
afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

function setup(initialRepo) {
  let bound = initialRepo;
  const approver = createCommandApprover({ ask: () => true });
  const keys = async (repo) => {
    const repoKey = repoKeyFor(repo);
    return [
      repoCommandKey("build", repoKey, BUILD),
      repoCommandKey("verify", repoKey, BUILD, "a".repeat(40)),
    ];
  };
  const guard = createRepoGuard({ approver });
  return {
    approver,
    guard,
    bind: (repo) => {
      bound = repo;
    },
    wrap: (listener) =>
      guard.changesRepo(() => bound, listener),
    approve: async (repo) => {
      for (const key of await keys(repo)) approver.approve(key, "x");
    },
    approvedCount: async (repo) =>
      (await keys(repo)).filter((key) => approver.isApproved(key)).length,
  };
}

function git(cwd, ...args) {
  return execFileSync(
    "git",
    ["-c", "user.name=T", "-c", "user.email=t@localhost", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
}

describe("repo approval keys", () => {
  it("is the same through symlinks, trailing slashes and dot segments", async () => {
    const repo = path.join(base, "repo");
    fs.mkdirSync(path.join(repo, "sub"), { recursive: true });
    fs.symlinkSync(repo, path.join(base, "link"), "dir");
    const key = repoKeyFor(repo);
    for (const alias of [
      `${repo}${path.sep}`,
      path.join(base, "link"),
      `${repo}${path.sep}sub${path.sep}..`,
    ]) {
      assert.equal(repoKeyFor(alias), key);
    }
  });

  it("separates verify approvals by the commit that will run", () => {
    assert.notEqual(
      repoCommandKey("verify", "/r", BUILD, "a".repeat(40)),
      repoCommandKey("verify", "/r", BUILD, "b".repeat(40)),
    );
  });
});

describe("changesRepo", () => {
  it("asks again after a sync pulls changed scripts", async () => {
    const remote = path.join(base, "remote.git");
    const peer = path.join(base, "peer");
    const mine = path.join(base, "mine");
    git(base, "init", "--quiet", "--bare", "-b", "main", remote);
    git(base, "clone", "--quiet", remote, peer);
    const commit = (text) => {
      fs.writeFileSync(path.join(peer, "package.json"), text);
      git(peer, "add", "-A");
      git(peer, "commit", "--quiet", "-m", "x");
      git(peer, "push", "--quiet", "origin", "HEAD:main");
    };
    commit("one");
    git(base, "clone", "--quiet", remote, mine);
    commit("two");

    const ctx = setup(mine);
    await ctx.approve(mine);
    const result = await ctx.wrap(() => gitRunner.syncRepo(mine))();
    assert.equal(result.outcome, "ff");
    assert.equal(fs.readFileSync(path.join(mine, "package.json"), "utf8"), "two");
    assert.equal(await ctx.approvedCount(mine), 0);
  });

  it("clears when the operation throws, and passes the error on", async () => {
    const ctx = setup(base);
    await ctx.approve(base);
    await assert.rejects(
      ctx.wrap(async () => {
        await ctx.approve(base);
        throw new Error("half done");
      })(),
      /half done/,
    );
    assert.equal(await ctx.approvedCount(base), 0);
  });

  it("clears the old and the new repo on rebind, and no other repo", async () => {
    const [a, b, c] = ["a", "b", "c"].map((name) => {
      const dir = path.join(base, name);
      fs.mkdirSync(dir);
      return dir;
    });
    const ctx = setup(a);
    for (const repo of [a, b, c]) await ctx.approve(repo);
    await ctx.wrap(() => ctx.bind(b))();
    assert.equal(await ctx.approvedCount(a), 0);
    assert.equal(await ctx.approvedCount(b), 0);
    assert.equal(await ctx.approvedCount(c), 2);
  });

  it("clears approvals given through another path to the same repo", async () => {
    const repo = path.join(base, "repo");
    const link = path.join(base, "link");
    fs.mkdirSync(repo);
    fs.symlinkSync(repo, link, "dir");
    const ctx = setup(link);
    await ctx.approve(repo);
    await ctx.wrap(() => null)();
    assert.equal(await ctx.approvedCount(repo), 0);
  });

  it("passes arguments and the result through, with no repo bound too", async () => {
    const ctx = setup(null);
    assert.deepEqual(await ctx.wrap((...args) => args)("event", 1), ["event", 1]);
  });
});

describe("repo guard", () => {
  const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  it("refuses the other kind until the last holder ends, even by throwing", async () => {
    const ctx = setup(base);
    const key = repoKeyFor(base);
    const build = () => ctx.guard.runCommand(key, () => "built");
    const write = ctx.wrap(() => "written");
    const [a, b, c] = [deferred(), deferred(), deferred()];

    const commands = [a, b].map((d) => ctx.guard.runCommand(key, () => d.promise));
    assert.equal((await write()).code, "repo-busy");
    a.resolve();
    await commands[0];
    assert.equal((await write()).code, "repo-busy");
    b.reject(new Error("crashed"));
    await assert.rejects(commands[1], /crashed/);
    assert.equal(await write(), "written");

    const change = ctx.wrap(() => c.promise)();
    assert.equal((await build()).code, "repo-busy");
    assert.equal(await write(), "written");
    assert.equal((await build()).code, "repo-busy");
    c.reject(new Error("half done"));
    await assert.rejects(change, /half done/);
    assert.equal(await build(), "built");
  });

  it("keeps approvals when a change is refused, and never blocks other repos", async () => {
    const other = path.join(base, "other");
    fs.mkdirSync(other);
    const ctx = setup(base);
    await ctx.approve(base);
    const running = deferred();
    const command = ctx.guard.runCommand(repoKeyFor(base), () => running.promise);
    assert.equal((await ctx.wrap(() => "written")()).code, "repo-busy");
    assert.equal(await ctx.approvedCount(base), 2);
    ctx.bind(other);
    assert.equal(await ctx.wrap(() => "written")(), "written");
    running.resolve();
    await command;
  });

  it("lets two opposite rebinds finish at the same time", async () => {
    const [a, b] = ["a", "b"].map((name) => path.join(base, name));
    for (const dir of [a, b]) fs.mkdirSync(dir);
    const ctx = setup(null);
    const rebind = (from, to) => {
      let bound = from;
      return ctx.guard.changesRepo(
        () => bound,
        async () => {
          await new Promise((resolve) => setImmediate(resolve));
          bound = to;
          return "bound";
        },
      )();
    };
    assert.deepEqual(await Promise.all([rebind(a, b), rebind(b, a)]), [
      "bound",
      "bound",
    ]);
    for (const dir of [a, b]) {
      assert.equal(await ctx.guard.runCommand(repoKeyFor(dir), () => "ok"), "ok");
    }
  });
});

// Reads the registrations in main.cjs and ipc/ as text; mainRepoHandlers.check.cjs runs them.
describe("repo handlers of the main process", () => {
  // Channels that never change the working tree, HEAD or the bound repo.
  // Anything else on project:* must be registered with ipcRepoChange.
  const READ_ONLY = new Set([
    "project:status",
    "project:branches",
    "project:remote-branches",
    "project:fetch-ref", // remote-tracking refs only; verify is keyed by commit
    "project:push-topic",
    "project:diff-stat",
    "project:commit-range",
    "project:merge-tree-check",
    "project:run-verify", // consumes approvals
    "project:land", // pushes a commit, local tree untouched
    "project:delete-remote-branch",
    "project:agent-push",
    "project:agent-log",
    "project:list-files",
    "project:read-file",
    "project:run-build", // consumes approvals
    "project:publish-build",
  ]);
  const CHANGES_REPO =
    /gitRunner\.(syncRepo|switchBranch|createOrSwitchBranch|pullCurrentBranch|commitAll|commitPaths)\(|buildRoom\.writeFile\(|imagePush\.pushChatImage\(|projectSetup\.runGitClone\(|saveBinds\(/;

  const read = (name) => fs.readFileSync(path.join(__dirname, name), "utf8");
  const WRAPPERS = ["ipcHandle", "ipcOn", "ipcRepoChange"];
  const isCode = (name) => /\.c?js$/.test(name) && !name.endsWith(".check.cjs");
  const files = [
    "main.cjs",
    ...fs.readdirSync(path.join(__dirname, "ipc")).filter(isCode).map((name) => `ipc/${name}`),
  ].map((name) => {
    const source = read(name).replace(/^\s*\/\/.*$/gm, "");
    const starts = [
      ...source.matchAll(
        /\b(ipcHandle|ipcOn|ipcRepoChange)\s*\(\s*(["'`])([^"'`]+)\2/g,
      ),
    ];
    return {
      name,
      source,
      beforeHandlers: source.slice(0, starts[0]?.index),
      handlers: starts.map((match, i) => ({
        wrapper: match[1],
        channel: match[3],
        body: source.slice(match.index, starts[i + 1]?.index),
      })),
    };
  });
  const handlers = files.flatMap((file) => file.handlers);

  it("finds every project channel the preload bridge can call", () => {
    const bridged = [...read("preload.cjs").matchAll(/["'`](project:[^"'`]+)["'`]/g)];
    assert.ok(bridged.length > 20);
    const found = new Set(handlers.map((h) => h.channel));
    assert.deepEqual(
      bridged.map((match) => match[1]).filter((name) => !found.has(name)),
      [],
    );
  });

  it("registers channels only by literal name through the helpers", () => {
    const uses = (file, name) =>
      file.source.match(new RegExp(`\\b${name}\\b`, "g"))?.length ?? 0;
    const extra = (file) =>
      WRAPPERS.map(
        (name) =>
          uses(file, name) - file.handlers.filter((h) => h.wrapper === name).length,
      );
    const [main, ...areas] = files;
    // Beyond literal registrations: each definition, the hand-over to ipc/, and
    // ipcRepoChange's own call to ipcHandle.
    assert.deepEqual(extra(main), [3, 2, 2]);
    // Only main.cjs and ipc/ may know the helpers at all, and never rename them.
    const everything = fs.readdirSync(__dirname, { recursive: true }).filter(isCode);
    const strangers = everything
      .map((name) => name.replaceAll("\\", "/"))
      .filter((name) => !files.some((file) => file.name === name))
      .filter((name) => /\bipc(Handle|On|RepoChange)\b/.test(read(name)));
    assert.deepEqual(strangers, []);
    const renamed = files.filter((file) => /\bipc(Handle|On|RepoChange)\s*:/.test(file.source));
    assert.deepEqual(renamed.map((file) => file.name), []);
    // An area names a helper only to register, or to take it or hand it on whole.
    for (const area of areas) {
      const source = area.source.replace(/\bregister\w+\(\{[^{}]*\}\)/g, "");
      assert.deepEqual(extra({ ...area, source }), [0, 0, 0], area.name);
    }
    // The import, ipcHandle's .handle and ipcOn's .on.
    assert.equal(uses(main, "ipcMain"), 3);
    assert.equal(main.source.match(/\bipcMain\.handle\(channel,/g).length, 1);
    const others = fs
      .readdirSync(__dirname, { recursive: true })
      .filter(isCode)
      .filter((name) => name !== "main.cjs" && /\bipcMain\b/.test(read(name)));
    assert.deepEqual(others, []);
  });

  it("registers every channel once", () => {
    const names = handlers.map((h) => h.channel);
    assert.deepEqual(names.filter((name, i) => names.indexOf(name) !== i), []);
  });

  it("no area changes a repo outside its registrations", () => {
    const hidden = files
      .filter((file) => file.name !== "main.cjs" && CHANGES_REPO.test(file.beforeHandlers))
      .map((file) => file.name);
    assert.deepEqual(hidden, []);
    // The one place that owns saveBinds only defines it.
    assert.doesNotMatch(read("projectBinds.cjs"), /\bsaveBinds\(/);
  });

  it("every project channel resets approvals or is listed as read-only", () => {
    const missing = handlers
      .filter((h) => h.channel.startsWith("project:"))
      .filter((h) => h.wrapper !== "ipcRepoChange" && !READ_ONLY.has(h.channel))
      .map((h) => h.channel);
    assert.deepEqual(missing, []);
  });

  it("no handler changes a repo without resetting approvals", () => {
    const unsafe = handlers
      .filter((h) => h.wrapper !== "ipcRepoChange" && CHANGES_REPO.test(h.body))
      .map((h) => h.channel);
    assert.deepEqual(unsafe, []);
  });

  it("repo commands run under the repo guard", () => {
    const unguarded = handlers
      .filter((h) => /buildRoom\.runBuild\(|\bapproveAndVerify\(|gitRunner\.runVerify\(/.test(h.body))
      .filter((h) => !h.body.includes("repoGuard.runCommand("))
      .map((h) => h.channel);
    assert.deepEqual(unguarded, []);
    const helpers = files
      .filter((file) => file.name !== "main.cjs")
      .filter((file) => /buildRoom\.runBuild\(|gitRunner\.runVerify\(/.test(file.beforeHandlers))
      .filter((file) => !file.beforeHandlers.includes("repoGuard.runCommand("))
      .map((file) => file.name);
    assert.deepEqual(helpers, []);
  });
});
