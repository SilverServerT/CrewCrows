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
