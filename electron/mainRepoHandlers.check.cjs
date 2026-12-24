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
const base = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "crew-main-")),
);
const userData = path.join(base, "user-data");
const handlers = new Map();
const dialogs = [];
let onDialog = () => {};
let pickedFolder = null;

// The owner's git config must not leak in; clone URLs map to local remotes.
const gitConfig = path.join(base, "gitconfig");
fs.writeFileSync(
  gitConfig,
  `[init]\n\tdefaultBranch = main\n[url "${base}/remotes/"]\n\tinsteadOf = https://example.invalid/\n`,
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
      showOpenDialogSync: () => (pickedFolder ? [pickedFolder] : undefined),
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
    const outside = SLOW.map((arg) =>
      arg
        .replace('"started"', JSON.stringify(started))
        .replace('"stop"', JSON.stringify(path.join(repo, "stop"))),
    );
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
    const hook = path.join(repo, ".git", "hooks", "pre-commit");
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(
      hook,
      "#!/bin/sh\n: > .git/started\nwhile [ ! -f .git/stop ]; do sleep 0.02; done\n",
      { mode: 0o755 },
    );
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
const imagesOn = (dir, ref) =>
  git(dir, "ls-tree", "-r", "--name-only", ref, ".crewcrows")
    .split("\n")
    .filter(Boolean);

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
  const status = () => git(repo, "status", "--porcelain");
  const branch = () => git(repo, "branch", "--show-current");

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

  it("builds on a crew-images branch that exists only on the remote", async () => {
    const theirs = peerPush(".crewcrows/images/peer.png", "peer");
    const result = await pushImage("mine");
    assert.equal(result.ok, true, result.error);
    assert.equal(git(remote, "rev-parse", "crew-images^"), theirs);
    assert.deepEqual(imagesOn(remote, "crew-images"), [
      result.path,
      ".crewcrows/images/peer.png",
    ]);
  });

  it("catches up when the local branch is behind, on it or on main", async () => {
    assert.equal((await pushImage("a")).ok, true);
    const theirs = peerPush("peer.txt", "1");
    assert.equal((await pushImage("b")).ok, true);
    git(repo, "merge-base", "--is-ancestor", theirs, "crew-images");
    git(repo, "switch", "--quiet", "main");
    peerPush("peer.txt", "2");
    assert.equal((await pushImage("c")).ok, true);
    assert.equal(imagesOn(remote, "crew-images").length, 3);
  });

  it("keeps unpushed local commits when both sides moved", async () => {
    assert.equal((await pushImage("a")).ok, true);
    fs.writeFileSync(path.join(repo, "local.txt"), "local");
    git(repo, "add", "-A");
    git(repo, "commit", "--quiet", "-m", "local");
    const mine = git(repo, "rev-parse", "HEAD");
    const theirs = peerPush("peer.txt", "1");
    const result = await pushImage("b");
    assert.equal(result.ok, true, result.error);
    for (const sha of [mine, theirs]) {
      git(remote, "merge-base", "--is-ancestor", sha, "crew-images");
    }
  });

  it("catches up once more when a mate pushes just before our push", async () => {
    const first = await pushImage("a");
    assert.equal(first.ok, true);
    // The mate's commit reaches the remote between our commit and our push.
    const theirs = peerPush("peer.txt", "1");
    git(remote, "update-ref", "refs/heads/crew-images", `${theirs}^`);
    const hook = path.join(repo, ".git", "hooks", "post-commit");
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(
      hook,
      `#!/bin/sh\nunset GIT_DIR GIT_INDEX_FILE\ngit -C "${peer}" push --quiet origin crew-images\n`,
      { mode: 0o755 },
    );
    const result = await pushImage("b");
    assert.equal(result.ok, true, result.error);
    git(remote, "merge-base", "--is-ancestor", theirs, "crew-images");
    assert.equal(imagesOn(remote, "crew-images").length, 2);
  });

  it("undoes a conflicting update and says so", async () => {
    assert.equal((await pushImage("a")).ok, true);
    fs.writeFileSync(path.join(repo, "same.txt"), "mine");
    git(repo, "add", "-A");
    git(repo, "commit", "--quiet", "-m", "local");
    const mine = git(repo, "rev-parse", "HEAD");
    const theirs = peerPush("same.txt", "theirs");
    git(repo, "switch", "--quiet", "main");
    const result = await pushImage("b");
    assert.equal(result.ok, false);
    assert.equal(result.code, "branch-conflict");
    assert.doesNotMatch(result.error, /credential|login/i);
    assert.equal(branch(), "main");
    assert.equal(status(), "");
    assert.equal(git(repo, "rev-parse", "crew-images"), mine);
    assert.equal(git(remote, "rev-parse", "crew-images"), theirs);
  });

  it("pushes the same image again from main and leaves nothing behind", async () => {
    const first = await pushImage("a");
    git(repo, "switch", "--quiet", "main");
    const again = await pushImage("a");
    assert.equal(again.ok, true, again.error);
    assert.equal(again.clean, true);
    assert.equal(again.commit, first.commit);
    git(repo, "switch", "--quiet", "main");
    assert.equal(status(), "");
    assert.equal((await pushImage("b")).ok, true);
  });

  it("removes only its own file when the commit fails", async () => {
    const hook = path.join(repo, ".git", "hooks", "pre-commit");
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    git(repo, "switch", "--quiet", "-c", "work");
    fs.writeFileSync(path.join(repo, "own.txt"), "own");
    const failed = await pushImage("a");
    assert.equal(failed.code, "commit-failed");
    assert.equal(status(), "?? own.txt");
    assert.equal(fs.existsSync(path.join(repo, ".crewcrows")), false);

    fs.rmSync(hook);
    const pushed = await pushImage("a");
    fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    git(repo, "switch", "--quiet", "main");
    git(repo, "switch", "--quiet", "work");
    assert.equal((await pushImage("a")).ok, true, "nothing new to commit");
    fs.writeFileSync(path.join(repo, "loose.png"), "x");
    assert.equal((await pushImage("b")).code, "commit-failed");
    assert.equal(fs.existsSync(path.join(repo, pushed.path)), true);
    assert.equal(status(), "?? loose.png\n?? own.txt");
  });

  it("does not switch away from uncommitted work, and publishes none of it", async () => {
    assert.equal((await pushImage("a")).ok, true);
    git(repo, "switch", "--quiet", "main");
    fs.writeFileSync(path.join(repo, "task.js"), "unfinished");
    git(repo, "add", "task.js");
    const result = await pushImage("b");
    assert.equal(result.code, "dirty");
    assert.equal(branch(), "main");
    assert.equal(status(), "M  task.js");
  });

  it("explains a refused push without blaming the login", async () => {
    git(repo, "switch", "--quiet", "-c", "crew/work");
    git(repo, "push", "--quiet", "origin", "crew/work");
    git(peer, "fetch", "--quiet", "origin");
    git(peer, "switch", "--quiet", "crew/work");
    fs.writeFileSync(path.join(peer, "p.txt"), "p");
    git(peer, "add", "-A");
    git(peer, "commit", "--quiet", "-m", "p");
    git(peer, "push", "--quiet", "origin", "crew/work");
    const result = await pushImage("a");
    assert.equal(result.code, "non-fast-forward");
    assert.equal(result.saved, true);
    assert.doesNotMatch(result.error, /credential|login/i);
    assert.match(result.error, /newer commits/);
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
