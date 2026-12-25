// Runs the real repo handlers of main.cjs with a stub Electron, against
// throwaway repos. No window, dialog or profile of the app is involved.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { describe, it, before, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");

const MAIN = path.join(__dirname, "main.cjs");
const base = fs.realpathSync.native(
  fs.mkdtempSync(path.join(os.tmpdir(), "crew-main-")),
);
const userData = path.join(base, "user-data");
const handlers = new Map();
const dialogs = [];
let onDialog = () => {};
let pickedFolder = null;

// The owner's git config must not leak in; clone URLs map to local remotes.
const gitConfig = path.join(base, "gitconfig");
// Git config and sh scripts treat a Windows backslash as an escape.
const slashed = (file) => file.replaceAll("\\", "/");
fs.writeFileSync(
  gitConfig,
  `[init]\n\tdefaultBranch = main\n[url "${slashed(base)}/remotes/"]\n\tinsteadOf = https://example.invalid/\n`,
);
process.env.GIT_CONFIG_GLOBAL = gitConfig;
process.env.GIT_CONFIG_NOSYSTEM = "1";

/** Accepts any property read, call or construction. */
function anything() {
  return new Proxy(function () {}, {
    get: (_t, key) =>
      key === "then" || key === Symbol.toPrimitive ? undefined : anything(),
    apply: () => anything(),
    construct: () => anything(),
  });
}

function withFallback(known) {
  return new Proxy(known, { get: (t, key) => t[key] ?? anything() });
}

function loadMain() {
  const electron = withFallback({
    app: withFallback({
      isPackaged: false,
      getPath: () => userData,
      requestSingleInstanceLock: () => true,
      whenReady: () => new Promise(() => {}),
    }),
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), on: () => {} },
    dialog: {
      showOpenDialog: async () => ({
        canceled: !pickedFolder,
        filePaths: pickedFolder ? [pickedFolder] : [],
      }),
      showMessageBoxSync: (_win, options) => {
        dialogs.push(options);
        onDialog();
        return 1;
      },
    },
  });
  const source = fs.readFileSync(MAIN, "utf8");
  const senderCheck = "function isTrustedIpcSender(channel, event) {";
  assert.ok(source.includes(senderCheck));
  const main = new Module(MAIN, module);
  main.filename = MAIN;
  main.paths = module.paths;
  const load = Module._load;
  Module._load = function (request, ...rest) {
    if (request === "electron") return electron;
    if (request === "electron-updater") return { autoUpdater: anything() };
    return load.call(this, request, ...rest);
  };
  try {
    main._compile(
      `${source.replace(senderCheck, `${senderCheck} return true;`)}\nregisterIpc();`,
      MAIN,
    );
  } finally {
    Module._load = load;
  }
}

function git(cwd, ...args) {
  return execFileSync(
    "git",
    ["-c", "user.name=T", "-c", "user.email=t@localhost", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();
}

const call = (channel, ...args) =>
  handlers.get(channel)({}, "crew", "room", ...args);

async function waitForFile(file) {
  for (let i = 0; i < 500 && !fs.existsSync(file); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(fs.existsSync(file), `${path.basename(file)} never appeared`);
}

let repo;
let count = 0;
const commit = (text) => {
  fs.writeFileSync(path.join(repo, "task.js"), `console.log("${text}")`);
  git(repo, "add", "-A");
  git(repo, "commit", "--quiet", "-m", text);
  return git(repo, "rev-parse", "HEAD");
};
const bind = (repoPath) =>
  fs.writeFileSync(
    path.join(userData, "projectbinds.json"),
    JSON.stringify({ "crew:room": repoPath }),
  );
const TASK = ["node", "task.js"];
// Reports that it started, then runs until the test creates the file "stop".
const SLOW = [
  "node",
  "-e",
  'const fs=require("fs");fs.writeFileSync("started","");const t=setInterval(()=>{if(fs.existsSync("stop"))clearInterval(t)},10)',
];

before(() => {
  fs.mkdirSync(userData);
  loadMain();
});
beforeEach(() => {
  dialogs.length = 0;
  onDialog = () => {};
  count += 1;
  repo = path.join(base, `repo-${count}`);
  fs.mkdirSync(repo);
  git(repo, "init", "--quiet", "-b", "main");
  bind(repo);
});
after(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe("project:run-verify", () => {
  it("asks again when a branch name points at a new commit", async () => {
    const first = commit("one");
    const one = await call("project:run-verify", TASK, 5000, "main");
    assert.match(one.output, /one/);
    await call("project:run-verify", TASK, 5000, first);
    assert.equal(dialogs.length, 1, "same commit by name or sha asks once");
    assert.match(dialogs[0].message, new RegExp(first.slice(0, 7)));
    commit("two");
    const two = await call("project:run-verify", TASK, 5000, "main");
    assert.match(two.output, /two/);
    assert.equal(dialogs.length, 2);
  });

  it("runs and proves the approved commit when the branch moves meanwhile", async () => {
    const approved = commit("approved");
    onDialog = () => {
      onDialog = () => {};
      commit("later");
    };
    const result = await call("project:run-verify", TASK, 5000, "main");
    assert.match(result.output, /approved/);
    onDialog = () => {
      throw new Error("asked to land");
    };
    // An accepted proof gets as far as the landing confirmation.
    await assert.rejects(
      call("project:land", "origin", "t", "main", approved, result.verifyProof),
      /asked to land/,
    );
  });

  it("refuses a ref it cannot resolve without asking or running", async () => {
    commit("one");
    for (const ref of ["origin/missing", "0".repeat(40), { a: 1 }, 7]) {
      const result = await call("project:run-verify", TASK, 5000, ref);
      assert.equal(result.ok, false);
      assert.equal(result.code, "invalid-ref");
      assert.ok(result.error);
    }
    assert.equal(dialogs.length, 0);
  });

  it("without a ref runs in the working tree and gives no landing proof", async () => {
    commit("one");
    fs.writeFileSync(path.join(repo, "task.js"), 'console.log("uncommitted")');
    const result = await call("project:run-verify", TASK, 5000);
    assert.match(result.output, /uncommitted/);
    assert.equal(result.passed, true);
    assert.equal(result.verifyProof, undefined);
    assert.match(dialogs[0].message, /working tree/);
  });
});

describe("commands and repo changes on one repo", () => {
  for (const [name, channel] of [
    ["build", "project:run-build"],
    ["in-tree verify", "project:run-verify"],
  ]) {
    it(`refuses a write while a ${name} runs, then allows it`, async () => {
      commit("one");
      const running = call(channel, SLOW, 20000);
      try {
        await waitForFile(path.join(repo, "started"));
        const refused = await call("project:write-file", "a.txt", "x");
        assert.equal(refused.ok, false);
        assert.equal(refused.code, "repo-busy");
        assert.equal(fs.existsSync(path.join(repo, "a.txt")), false);
        const read = await call("project:read-file", "task.js");
        assert.equal(read.ok, true);
      } finally {
        fs.writeFileSync(path.join(repo, "stop"), "");
      }
      assert.equal((await running).passed, true);
      assert.equal((await call("project:write-file", "a.txt", "x")).ok, true);
    });
  }

  it("allows a write while verify runs on a commit in its own worktree", async () => {
    const head = commit("one");
    const started = path.join(repo, "started");
    // Paths go in as arguments: inside the script, a long temp path would
    // pass the length limit of one argument.
    const outside = [
      ...SLOW.map((arg) =>
        arg
          .replace('"started"', "process.argv[1]")
          .replace('"stop"', "process.argv[2]"),
      ),
      started,
      path.join(repo, "stop"),
    ];
    const running = call("project:run-verify", outside, 20000, head);
    try {
      await waitForFile(started);
      assert.equal((await call("project:write-file", "a.txt", "x")).ok, true);
    } finally {
      fs.writeFileSync(path.join(repo, "stop"), "");
    }
    assert.equal((await running).passed, true);
  });

  it("refuses a build during a slow repo change, without asking", async () => {
    commit("one");
    // An agent's commit runs no hooks, but git still runs the owner's filters.
    fs.writeFileSync(
      path.join(repo, ".git", "slow.sh"),
      ": > .git/started\nwhile [ ! -f .git/stop ]; do sleep 0.02; done\ncat\n",
    );
    git(repo, "config", "filter.slow.clean", "sh .git/slow.sh");
    fs.writeFileSync(path.join(repo, ".git", "info", "attributes"), "b.txt filter=slow\n");
    fs.writeFileSync(path.join(repo, "b.txt"), "b");
    const committing = call("project:agent-commit", "slow");
    try {
      await waitForFile(path.join(repo, ".git", "started"));
      const refused = await call("project:run-build", TASK, 5000);
      assert.equal(refused.code, "repo-busy");
      assert.equal(dialogs.length, 0);
    } finally {
      fs.writeFileSync(path.join(repo, ".git", "stop"), "");
    }
    assert.equal((await committing).ok, true);
    assert.equal((await call("project:run-build", TASK, 5000)).passed, true);
  });

  it("never refuses sequential agent work or parallel writes", async () => {
    commit("one");
    for (let i = 0; i < 3; i += 1) {
      const text = `console.log("round ${i}")`;
      assert.equal((await call("project:write-file", "task.js", text)).ok, true);
      const built = await call("project:run-build", TASK, 5000);
      assert.match(built.output, new RegExp(`round ${i}`));
      assert.equal((await call("project:agent-commit", `r${i}`)).ok, true);
    }
    const writes = await Promise.all(
      ["a", "b", "c"].map((name) => call("project:write-file", name, name)),
    );
    assert.deepEqual(writes.map((r) => r.ok), [true, true, true]);
  });

  it("frees the repo after a command that ignores the timeout signal", async () => {
    commit("one");
    const stubborn = [
      "node",
      "-e",
      'process.on("SIGTERM",()=>{});setTimeout(()=>{},60000)',
    ];
    const result = await call("project:run-build", stubborn, 5000);
    assert.equal(result.timedOut, true);
    assert.equal((await call("project:write-file", "a.txt", "x")).ok, true);
  });
});

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(24, 1),
]);
const pushImage = (name, bytes = PNG) =>
  call(
    "project:push-chat-image",
    `data:image/png;base64,${bytes.toString("base64")}`,
    `${name}.png`,
  );

describe("project:push-chat-image", () => {
  let remote;
  let peer;
  const identify = (dir) => {
    git(dir, "config", "user.name", "T");
    git(dir, "config", "user.email", "t@localhost");
  };
  /** A crew mate adds a file to the shared branch. */
  const peerPush = (file, text) => {
    git(peer, "fetch", "--quiet", "origin");
    const exists = git(peer, "branch", "-r").includes("origin/crew-images");
    git(peer, "switch", "--quiet", "-C", "crew-images", exists ? "origin/crew-images" : "origin/main");
    fs.mkdirSync(path.join(peer, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(peer, file), text);
    git(peer, "add", "-A");
    git(peer, "commit", "--quiet", "-m", "peer");
    git(peer, "push", "--quiet", "origin", "crew-images");
    return git(peer, "rev-parse", "HEAD");
  };
  /** Everything of the owner's that an image push must leave alone. */
  const ownerState = () => ({
    head: git(repo, "rev-parse", "HEAD"),
    branch: git(repo, "branch", "--show-current"),
    branches: git(repo, "for-each-ref", "refs/heads"),
    index: git(repo, "ls-files", "-s"),
    status: git(repo, "status", "--porcelain"),
    worktrees: git(repo, "worktree", "list"),
  });
  /** Pushes an image and checks that nothing local changed. */
  const pushUntouched = async (name) => {
    const before = ownerState();
    const result = await pushImage(name);
    assert.deepEqual(ownerState(), before);
    return result;
  };
  /** Commits on the remote that are not in `known`, as changed file lists. */
  const published = (ref, known) =>
    git(remote, "log", "--format=", "--name-only", ref, `^${known}`)
      .split("\n")
      .filter(Boolean);
  const hook = (dir, name, body) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  };

  beforeEach(() => {
    remote = path.join(base, `remote-${count}.git`);
    peer = path.join(base, `peer-${count}`);
    git(base, "init", "--quiet", "--bare", "-b", "main", remote);
    commit("one");
    git(repo, "remote", "add", "origin", remote);
    git(repo, "push", "--quiet", "-u", "origin", "main");
    git(base, "clone", "--quiet", remote, peer);
    identify(peer);
  });

  it("publishes only the image, never unpushed commits or staged work", async () => {
    const trunk = git(remote, "rev-parse", "main");
    commit("unpushed on main");
    git(repo, "tag", "-a", "private", "-m", "private");
    git(repo, "config", "push.followTags", "true");
    fs.writeFileSync(path.join(repo, "staged.txt"), "x");
    git(repo, "add", "staged.txt");
    fs.writeFileSync(path.join(repo, "task.js"), "unfinished");
    const first = await pushUntouched("a");
    assert.equal(first.ok, true, first.error);
    assert.equal(first.branch, "crew-images");
    assert.equal(first.remote, "origin");
    assert.equal(git(remote, "rev-parse", "--short=12", "crew-images"), first.commit);
    assert.deepEqual(published("crew-images", trunk), [first.path]);

    git(repo, "stash", "--quiet");
    git(repo, "switch", "--quiet", "-c", "feature");
    commit("unpushed on feature");
    const second = await pushUntouched("b");
    assert.equal(second.ok, true, second.error);
    assert.deepEqual(published("crew-images", first.commit), [second.path]);
    assert.equal(git(remote, "for-each-ref", "--format=%(refname)"), "refs/heads/crew-images\nrefs/heads/main");
    assert.equal(git(repo, "show", `${second.remote}/${second.branch}:${second.path}`).length > 0, true);
  });

  it("builds on the remote branch and leaves local commits on it alone", async () => {
    const theirs = peerPush(".crewcrows/images/peer.png", "peer");
    git(repo, "switch", "--quiet", "-c", "crew-images");
    commit("never pushed");
    const result = await pushUntouched("mine");
    assert.equal(result.ok, true, result.error);
    assert.equal(git(remote, "rev-parse", "crew-images^"), theirs);
    assert.deepEqual(published("crew-images", theirs), [result.path]);
  });

  it("is not blocked by a stray copy, and pushes the same image only once", async () => {
    const first = await pushUntouched("a");
    fs.mkdirSync(path.dirname(path.join(repo, first.path)), { recursive: true });
    fs.writeFileSync(path.join(repo, first.path), PNG);
    const again = await pushUntouched("a");
    assert.equal(again.ok, true, again.error);
    assert.equal(again.clean, true);
    assert.equal(again.commit, first.commit);
    assert.equal(again.branch, "crew-images");
  });

  it("names the default branch when the image is already there", async () => {
    const first = await pushImage("a");
    git(remote, "update-ref", "refs/heads/main", "refs/heads/crew-images");
    git(remote, "update-ref", "-d", "refs/heads/crew-images");
    const again = await pushImage("a");
    assert.equal(again.clean, true);
    assert.equal(again.branch, "main");
    assert.equal(again.commit, first.commit);
  });

  it("tries again when a mate pushes just before our push", async () => {
    assert.equal((await pushImage("a")).ok, true);
    const theirs = peerPush("peer.txt", "1");
    git(remote, "update-ref", "refs/heads/crew-images", `${theirs}^`);
    // A filter runs while the image is being added, after the fetch.
    hook(
      path.join(repo, ".git"),
      "race",
      `cat\nunset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE\ngit -C "${slashed(peer)}" push --quiet origin crew-images >&2`,
    );
    git(repo, "config", "filter.race.clean", slashed(path.join(repo, ".git", "race")));
    fs.writeFileSync(path.join(repo, ".git", "info", "attributes"), "*.png filter=race\n");
    const result = await pushUntouched("b");
    assert.equal(result.ok, true, result.error);
    assert.equal(git(remote, "rev-parse", "crew-images^"), theirs);
    assert.deepEqual(published("crew-images", theirs), [result.path]);
  });

  it("explains an empty remote, an unreachable one and a refused push", async () => {
    const refused = path.join(remote, "hooks");
    hook(refused, "pre-receive", "exit 1");
    const rejected = await pushUntouched("a");
    assert.equal(rejected.code, "push-rejected");
    assert.doesNotMatch(rejected.error, /saved .* in the repo/i);

    git(repo, "remote", "set-url", "origin", path.join(base, "gone.git"));
    const offline = await pushUntouched("a");
    assert.equal(offline.code, "fetch-failed");
    assert.match(offline.error, /connection/);

    const empty = path.join(base, `empty-${count}.git`);
    git(base, "init", "--quiet", "--bare", "-b", "main", empty);
    git(repo, "remote", "set-url", "origin", empty);
    const none = await pushUntouched("a");
    assert.equal(none.code, "remote-empty");
    assert.match(none.error, /first/);
    assert.equal(git(empty, "for-each-ref"), "");
  });

  it("finds the default branch when the remote HEAD names a missing one", async () => {
    git(repo, "push", "--quiet", "origin", "main:develop");
    git(remote, "update-ref", "-d", "refs/heads/main");
    assert.equal((await pushImage("a")).ok, true);
    git(remote, "update-ref", "refs/heads/other", "refs/heads/develop");
    git(remote, "update-ref", "-d", "refs/heads/crew-images");
    assert.equal((await pushUntouched("b")).code, "no-default-branch");
  });

  it("never runs anything from the remote tree, only pre-push at home", async () => {
    const log = path.join(base, `ran-${count}`);
    const job = (who) => `echo "${who} $1" >> "${log}"`;
    const HOOKS = [
      "pre-commit",
      "prepare-commit-msg",
      "commit-msg",
      "post-commit",
      "post-checkout",
      "post-index-change",
    ];
    // What husky-like setups do: the hook starts a script of the project.
    peerPush(".gitattributes", "* filter=job\n");
    hook(peer, "job.sh", job("remote"));
    for (const name of [...HOOKS, "pre-push"]) {
      hook(path.join(peer, "hooks"), name, job("remote"));
    }
    git(peer, "add", "-A");
    git(peer, "commit", "--quiet", "-m", "jobs");
    git(peer, "push", "--quiet", "origin", "crew-images");
    fs.rmSync(log, { force: true });

    hook(repo, "job.sh", job("own"));
    for (const name of [...HOOKS, "pre-push"]) {
      hook(path.join(repo, "hooks"), name, `./job.sh ${name}`);
    }
    git(repo, "config", "core.hooksPath", "hooks");
    git(repo, "config", "filter.job.smudge", "./job.sh smudge");
    git(repo, "config", "filter.job.clean", "./job.sh clean");
    git(repo, "config", "core.fsmonitor", "./job.sh");
    const result = await pushImage("a");
    assert.equal(result.ok, true, result.error);
    const ran = fs.readFileSync(log, "utf8");
    assert.doesNotMatch(ran, /remote/);
    assert.match(ran, /^own pre-push$/m);
    for (const name of HOOKS.slice(0, 5)) assert.ok(!ran.includes(name), name);
  });

  it("refuses a remote branch whose image folder is a link", async () => {
    peerPush("x", "x");
    fs.mkdirSync(path.join(base, `outside-${count}`));
    fs.symlinkSync(path.join(base, `outside-${count}`), path.join(peer, ".crewcrows"));
    git(peer, "add", "-A");
    git(peer, "commit", "--quiet", "-m", "link");
    git(peer, "push", "--quiet", "origin", "crew-images");
    assert.equal((await pushUntouched("a")).code, "write-failed");
    assert.deepEqual(fs.readdirSync(path.join(base, `outside-${count}`)), []);
  });
});

describe("project binding", () => {
  const binds = () =>
    JSON.parse(fs.readFileSync(path.join(userData, "projectbinds.json"), "utf8"));
  const save = (value) =>
    fs.writeFileSync(path.join(userData, "projectbinds.json"), JSON.stringify(value));
  const other = (channel) =>
    handlers.get("project:status")({}, "crew", channel);

  it("unbinds a room that a legacy crew binding also serves", async () => {
    commit("one");
    for (const value of [{ crew: repo }, { crew: repo, "crew:room": repo }]) {
      save(value);
      assert.ok((await call("project:status")).status);
      assert.equal((await call("project:unbind")).ok, true);
      assert.equal((await call("project:status")).status, null);
      assert.equal((await call("project:write-file", "a.txt", "x")).code, "not-bound");
      assert.ok((await other("other-room")).status, "other rooms keep their repo");
    }
    pickedFolder = repo;
    assert.equal((await call("project:pick")).ok, true);
    assert.ok((await call("project:status")).status);
  });

  it("leaves no trace of the room without a legacy binding", async () => {
    commit("one");
    await call("project:unbind");
    assert.deepEqual(binds(), {});
  });

  it("clones and binds an empty repo", async () => {
    const remotes = path.join(base, "remotes");
    fs.mkdirSync(remotes, { recursive: true });
    git(remotes, "init", "--quiet", "--bare", "-b", "main", "empty.git");
    save({});
    pickedFolder = fs.mkdtempSync(path.join(base, "parent-"));
    const result = await call(
      "project:clone-repo",
      "https://example.invalid/empty.git",
    );
    assert.equal(result.ok, true, result.error);
    assert.equal(result.status.branch, "main");
    assert.equal(result.status.head, "");
    assert.equal(result.status.dirty, false);
    assert.ok(fs.existsSync(path.join(pickedFolder, "empty", ".git")));
    assert.equal((await call("project:status")).status.name, "empty");
    assert.equal((await call("project:write-file", "a.txt", "x")).ok, true);
    assert.equal((await call("project:agent-commit", "first")).ok, true);
    assert.match((await call("project:status")).status.head, /^[0-9a-f]{12}$/);
  });
});

describe("project:run-verify with installed packages", () => {
  const CHECK = ["node", "-e", 'console.log(require("dep"))'];
  const manifest = (version) => {
    fs.writeFileSync(
      path.join(repo, "package.json"),
      JSON.stringify({ dependencies: { dep: version } }),
    );
    fs.writeFileSync(path.join(repo, "package-lock.json"), `lock ${version}`);
  };
  const dep = () => path.join(repo, "node_modules", "dep", "index.js");
  beforeEach(() => {
    fs.writeFileSync(path.join(repo, ".gitignore"), "node_modules\n");
    manifest("1");
    fs.mkdirSync(path.dirname(dep()), { recursive: true });
    fs.writeFileSync(dep(), 'module.exports = "dep works"');
  });

  it("uses a copy, so the command cannot change the owner's packages", async () => {
    const head = commit("one");
    const result = await call("project:run-verify", CHECK, 20000, head);
    assert.equal(result.passed, true, result.output);
    assert.match(result.output, /dep works/);
    assert.ok(result.verifyProof);
    const vandal = [
      "node",
      "-e",
      'const p=require.resolve("dep");require("fs").writeFileSync(p,"x");require("fs").rmSync("node_modules",{recursive:true})',
    ];
    assert.equal((await call("project:run-verify", vandal, 20000, head)).passed, true);
    assert.match(fs.readFileSync(dep(), "utf8"), /dep works/);
    assert.equal(git(repo, "worktree", "list").split("\n").length, 1);
  });

  it("does not test a commit against packages of another version", async () => {
    commit("one");
    git(repo, "switch", "--quiet", "-c", "topic");
    manifest("2");
    const topic = commit("bump");
    git(repo, "switch", "--quiet", "main");
    const result = await call("project:run-verify", CHECK, 20000, topic);
    assert.equal(result.passed, false);
    assert.equal(result.verifyProof, undefined);
    assert.match(result.output, /different dependencies/);
  });

  it("refuses repo changes while the packages are being copied", async () => {
    const head = commit("one");
    const asked = new Promise((resolve) => {
      onDialog = resolve;
    });
    const running = call("project:run-verify", CHECK, 20000, head);
    await asked;
    const write = await call("project:write-file", "a.txt", "x");
    assert.equal(write.code, "repo-busy");
    assert.equal((await running).passed, true);
  });
});

describe("project:new", () => {
  const binds = () =>
    JSON.parse(fs.readFileSync(path.join(userData, "projectbinds.json"), "utf8"));
  const save = (value) =>
    fs.writeFileSync(path.join(userData, "projectbinds.json"), JSON.stringify(value));
  const invoke = (channel, ...args) => handlers.get(channel)({}, ...args);
  let projects;

  beforeEach(async () => {
    projects = path.join(base, `projects-${count}`);
    fs.mkdirSync(projects);
    pickedFolder = projects;
    assert.equal((await invoke("new-project:choose-base")).ok, true);
    pickedFolder = null;
    save({});
  });

  it("creates, links the room and previews without a path", async () => {
    const preview = await invoke("new-project:preview", "My App");
    assert.equal(preview.folderName, "My-App");
    assert.equal(preview.baseName, path.basename(projects));
    const result = await call("project:new", "My App");
    assert.equal(result.ok, true, result.error);
    assert.equal(result.status.name, "My-App");
    assert.deepEqual(binds(), { "crew:room": path.join(projects, "My-App") });
    assert.deepEqual((await call("project:status")).status, result.status);
  });

  it("refuses a room that already has a repo, also a legacy one", async () => {
    commit("one");
    for (const value of [{ "crew:room": repo }, { crew: repo }]) {
      save(value);
      const result = await call("project:new", "Other");
      assert.equal(result.code, "already-bound");
      assert.deepEqual(binds(), value);
    }
    assert.deepEqual(fs.readdirSync(projects), []);
  });

  it("makes one project when asked twice at once", async () => {
    const results = await Promise.all(
      ["one", "two"].map((name) => call("project:new", name)),
    );
    assert.deepEqual(results.map((r) => r.ok).sort(), [false, true]);
    assert.equal(fs.readdirSync(projects).length, 1);
  });

  it("refuses a missing room or crew", async () => {
    for (const [crew, room] of [["", "room"], ["crew", ""], ["crew", "__proto__"]]) {
      const result = await invoke("project:new", crew, room, "x");
      assert.equal(result.ok, false);
    }
    assert.deepEqual(fs.readdirSync(projects), []);
  });
});
