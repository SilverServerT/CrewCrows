const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const gitRunner = require("./gitRunner.cjs");
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";

for (const step of ["commit", "branch"]) {
  test(`trial: an agent's ${step} runs no project hook`, async () => {
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "trial-")));
    const git = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8" });
    git("init", "-q", "-b", "main");
    git("config", "user.name", "T");
    git("config", "user.email", "t@localhost");
    git("commit", "-q", "--allow-empty", "-m", "one");
    git("config", "core.hooksPath", ".husky");
    fs.mkdirSync(path.join(repo, ".husky"));
    for (const n of ["pre-commit", "post-checkout"])
      fs.writeFileSync(path.join(repo, ".husky", n), "#!/bin/sh\n: > hook-ran\n", { mode: 0o755 });
    if (step === "commit") await gitRunner.commitAll(repo, "two");
    else await gitRunner.createOrSwitchBranch(repo, "topic/x");
    assert.equal(fs.existsSync(path.join(repo, "hook-ran")), false);
  });
}
