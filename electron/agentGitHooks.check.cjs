// An agent's git steps never run a project's hooks; its Git LFS files still
// reach the remote. Throwaway repos only.
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { writeFile } = require("./buildRoom.cjs");
const gitRunner = require("./gitRunner.cjs");

const HOOKS = [
  "pre-commit",
  "prepare-commit-msg",
  "commit-msg",
  "post-commit",
  "post-checkout",
  "post-merge",
  "pre-rebase",
  "post-rewrite",
  "pre-push",
  "reference-transaction",
];
const hasLfs = spawnSync("git", ["lfs", "version"]).status === 0;
const slashed = (file) => file.replaceAll("\\", "/");
const saved = {
  GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
  GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM,
};
let base;
let repo;
let remote;
let other;
let log;
let count = 0;

const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const write = (dir, name, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), text);
};
const ran = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "");

/** Hooks as husky-like tools set them up: ordinary files of the project. */
function useProjectHooks() {
  for (const name of HOOKS) {
    const file = path.join(repo, ".hooks", name);
    write(repo, `.hooks/${name}`, `#!/bin/sh\necho ${name} >> "${slashed(log)}"\n`);
    fs.chmodSync(file, 0o755);
  }
  git(repo, "config", "core.hooksPath", ".hooks");
}

before(() => {
  base = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "crew-agent-git-")),
  );
  const config = path.join(base, "gitconfig");
  fs.writeFileSync(
    config,
    "[user]\n\tname = T\n\temail = t@localhost\n[init]\n\tdefaultBranch = main\n",
  );
  process.env.GIT_CONFIG_GLOBAL = config;
  process.env.GIT_CONFIG_NOSYSTEM = "1";
});
after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(base, { recursive: true, force: true });
});
beforeEach(() => {
  count += 1;
  remote = path.join(base, `remote-${count}.git`);
  repo = path.join(base, `repo-${count}`);
  other = path.join(base, `other-${count}`);
  log = path.join(base, `ran-${count}`);
  git(base, "init", "-q", "--bare", remote);
  git(base, "clone", "-q", remote, repo);
  write(repo, "a.txt", "one\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "one");
  git(repo, "push", "-q", "-u", "origin", "main");
  git(base, "clone", "-q", remote, other);
});

describe("an agent's git steps", () => {
  it("run no project hook: branch, commit, push and pull", async () => {
    useProjectHooks();
    await gitRunner.createOrSwitchBranch(repo, "topic/x");
    write(repo, "b.txt", "two\n");
    assert.equal((await gitRunner.commitAll(repo, "two")).clean, false);
    await gitRunner.pushCurrentBranch(repo);
    git(other, "fetch", "-q");
    git(other, "switch", "-q", "topic/x");
    write(other, "c.txt", "three\n");
    git(other, "add", "-A");
    git(other, "commit", "-q", "-m", "three");
    git(other, "push", "-q");
    write(repo, "d.txt", "four\n");
    await gitRunner.commitAll(repo, "four");
    await gitRunner.pullCurrentBranch(repo);
    assert.ok(fs.existsSync(path.join(repo, "c.txt")));
    await gitRunner.createOrSwitchBranch(repo, "main");
    assert.equal(ran(), "");
  });

  it("leave the owner's own steps their hooks", async () => {
    useProjectHooks();
    write(repo, "b.txt", "two\n");
    await gitRunner.commitAll(repo, "two");
    git(repo, "branch", "topic/y");
    await gitRunner.switchBranch(repo, "topic/y");
    assert.match(ran(), /^post-checkout$/m);
    assert.doesNotMatch(ran(), /commit$/m);
  });

  it("leave new secret files out of a commit, and say how many", async () => {
    await gitRunner.createOrSwitchBranch(repo, "topic/env");
    write(repo, "app/.env", "PASSWORD=fake\n");
    write(repo, "[a].pem", "fake\n");
    assert.deepEqual(
      { ...(await gitRunner.commitAll(repo, "nothing")), head: "" },
      { clean: true, head: "", subject: "", files: 0, skipped: 2 },
    );
    write(repo, ".env.example", "PASSWORD=\n");
    write(repo, "b.txt", "two\n");
    const made = await gitRunner.commitAll(repo, "two");
    assert.equal(made.files, 2);
    assert.equal(made.skipped, 2);
    assert.equal(
      git(repo, "ls-tree", "-r", "--name-only", "HEAD"),
      ".env.example\na.txt\nb.txt",
    );
    // Still there, and still not staged.
    assert.ok(fs.existsSync(path.join(repo, "app/.env")));
    assert.equal(git(repo, "diff", "--cached", "--name-only"), "");
  });

  it("still commit a file of that kind that the project already keeps", async () => {
    write(repo, "test.pem", "public test file\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "test file");
    write(repo, "test.pem", "changed\n");
    const made = await gitRunner.commitAll(repo, "change");
    assert.equal(made.files, 1);
    assert.equal(made.skipped, 0);
  });

  it("leave secret files out of a project's first commit too", async () => {
    const fresh = path.join(base, `fresh-${count}`);
    git(base, "init", "-q", fresh);
    write(fresh, ".env", "PASSWORD=fake\n");
    write(fresh, "a.txt", "one\n");
    await gitRunner.commitAll(fresh, "first");
    assert.equal(git(fresh, "ls-tree", "-r", "--name-only", "HEAD"), "a.txt");
  });

  it("never push the remote's own main branch, whatever its name", async () => {
    git(repo, "switch", "-q", "-c", "develop");
    git(repo, "push", "-q", "-u", "origin", "develop");
    git(remote, "symbolic-ref", "HEAD", "refs/heads/develop");
    const kept = git(remote, "rev-parse", "develop");
    write(repo, "b.txt", "two\n");
    await gitRunner.commitAll(repo, "two");
    const refused = { code: "trunk-protected" };
    await assert.rejects(gitRunner.pushCurrentBranch(repo), refused);
    await assert.rejects(gitRunner.pushTopic(repo, "origin", "develop"), refused);
    assert.equal(git(remote, "rev-parse", "develop"), kept);
    await gitRunner.createOrSwitchBranch(repo, "topic/z");
    assert.equal((await gitRunner.pushCurrentBranch(repo)).branch, "topic/z");
  });

  it(
    "send Git LFS files along with a push",
    { skip: hasLfs ? false : "Git LFS is not installed" },
    async () => {
      git(repo, "lfs", "install", "--local");
      git(repo, "switch", "-q", "-c", "topic/lfs");
      git(repo, "lfs", "track", "*.bin");
      write(repo, "big.bin", "large file");
      await gitRunner.commitAll(repo, "large");
      assert.match(git(repo, "show", "HEAD:big.bin"), /git-lfs/);
      await gitRunner.pushCurrentBranch(repo);
      const oid = /sha256:([0-9a-f]{64})/.exec(git(repo, "show", "HEAD:big.bin"))[1];
      const stored = path.join(remote, "lfs", "objects", oid.slice(0, 2), oid.slice(2, 4), oid);
      assert.equal(fs.readFileSync(stored, "utf8"), "large file");
    },
  );

  it("can't write the hooks that run when the owner syncs", () => {
    git(repo, "config", "core.hooksPath", "tools/hooks");
    write(repo, "tools/hooks/pre-push", "#!/bin/sh\n");
    fs.symlinkSync("tools/hooks", path.join(repo, "linked"));
    for (const rel of [
      "tools/hooks/pre-push",
      "tools/hooks/new/post-merge",
      "linked/pre-push",
      ".husky/pre-commit",
      ".Husky/pre-commit",
      "lefthook.yml",
      ".pre-commit-config.yaml",
    ]) {
      assert.equal(writeFile(repo, rel, "changed").code, "hook-file", rel);
    }
    assert.equal(fs.readFileSync(path.join(repo, "tools/hooks/pre-push"), "utf8"), "#!/bin/sh\n");
    assert.equal(writeFile(repo, "tools/build.js", "ok").ok, true);
    assert.equal(writeFile(repo, "src/hooks/useThing.ts", "ok").ok, true);
  });

  it("can still write when the hooks folder is outside the project or is the project", () => {
    for (const folder of [path.join(base, "elsewhere"), "."]) {
      git(repo, "config", "core.hooksPath", folder);
      assert.equal(writeFile(repo, "a.txt", "ok").ok, true, folder);
    }
  });
});
