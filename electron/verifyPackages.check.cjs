const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { copyInstalledPackages, noteFor } = require("./verifyPackages.cjs");

let base;
let repo;
let scratch;
const write = (root, rel, text = "") => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const both = (rel, text) => {
  write(repo, rel, text);
  write(scratch, rel, text);
};
const inScratch = (rel) => path.join(scratch, rel);
const copy = (tracked, limits) =>
  copyInstalledPackages({ repoPath: repo, scratchPath: scratch, tracked, limits });

beforeEach(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "crew-pkgs-")));
  repo = path.join(base, "repo");
  scratch = path.join(base, "scratch");
  both("package.json", '{"dependencies":{"a":"1"}}');
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

describe("copyInstalledPackages", () => {
  it("copies root and workspace packages, modes and inner links", async () => {
    both("web/package.json", "{}");
    write(repo, "node_modules/a/cli.js", "a");
    fs.chmodSync(path.join(repo, "node_modules/a/cli.js"), 0o755);
    write(repo, "node_modules/.cache/big", "cache");
    write(repo, "web/node_modules/b/index.js", "b");
    fs.mkdirSync(path.join(repo, "node_modules/.bin"));
    fs.symlinkSync("../a/cli.js", path.join(repo, "node_modules/.bin/a"));
    // npm workspaces link to the checkout; an absolute link must not lead back.
    fs.symlinkSync(path.join(repo, "web"), path.join(repo, "node_modules/web"));
    const result = await copy(["package.json", "web/package.json"]);
    assert.deepEqual(result, { copied: 2, reason: "" });
    assert.equal(fs.readFileSync(inScratch("node_modules/.bin/a"), "utf8"), "a");
    // Windows has no executable bit.
    if (process.platform !== "win32") {
      assert.ok(fs.statSync(inScratch("node_modules/a/cli.js")).mode & 0o100);
    }
    assert.equal(fs.existsSync(inScratch("node_modules/.cache")), false);
    assert.equal(
      fs.realpathSync(inScratch("node_modules/web")),
      inScratch("web"),
    );
    assert.equal(fs.readFileSync(inScratch("web/node_modules/b/index.js"), "utf8"), "b");
  });

  it("copies packages when the commit adds a folder the checkout lacks", async () => {
    write(repo, "node_modules/a/index.js", "a");
    write(scratch, "added/package.json", "{}");
    const result = await copy(["added/package.json", "package.json"]);
    assert.deepEqual(result, { copied: 1, reason: "" });
  });

  it("never links to anything outside the scratch worktree", async () => {
    write(base, "linked/index.js", "owner");
    write(repo, "node_modules/a/index.js", "a");
    fs.symlinkSync(path.join(base, "linked"), path.join(repo, "node_modules/abs"));
    fs.symlinkSync("../../linked", path.join(repo, "node_modules/rel"));
    assert.equal((await copy(["package.json"])).copied, 1);
    assert.deepEqual(fs.readdirSync(inScratch("node_modules")), ["a"]);
  });

  it("skips a node_modules that is itself a link", async () => {
    write(base, "linked/a/index.js", "owner");
    fs.symlinkSync(path.join(base, "linked"), path.join(repo, "node_modules"));
    assert.deepEqual(await copy(["package.json"]), { copied: 0, reason: "missing" });
  });

  it("skips when the commit asks for other dependencies, not other scripts", async () => {
    write(repo, "node_modules/a/index.js", "a");
    write(scratch, "package.json", '{"scripts":{"x":"y"},"dependencies":{"a":"1"}}');
    assert.equal((await copy(["package.json"])).copied, 1);
    fs.rmSync(inScratch("node_modules"), { recursive: true });
    write(scratch, "package.json", '{"dependencies":{"a":"2"}}');
    assert.equal((await copy(["package.json"])).reason, "different");
    write(scratch, "package.json", '{"dependencies":{"a":"1"}}');
    write(scratch, "yarn.lock", "new");
    assert.equal((await copy(["package.json", "yarn.lock"])).reason, "different");
    assert.equal(fs.existsSync(inScratch("node_modules")), false);
  });

  it("stops at the size limit and removes the partial copy", async () => {
    for (let i = 0; i < 20; i += 1) write(repo, `node_modules/a/${i}`, "12345");
    for (const limits of [{ maxBytes: 20, maxFiles: 99 }, { maxBytes: 999, maxFiles: 3 }]) {
      assert.deepEqual(await copy(["package.json"], limits), {
        copied: 0,
        reason: "too-large",
      });
      assert.equal(fs.existsSync(inScratch("node_modules")), false);
    }
  });

  it("stays silent for repos without packages", async () => {
    assert.deepEqual(await copy([]), { copied: 0, reason: "" });
    assert.equal(noteFor(""), "");
    assert.match(noteFor("missing"), /node_modules/);
  });
});
