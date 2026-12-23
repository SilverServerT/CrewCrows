// Checks for projectSetup.cjs — run with: node --test electron/projectSetup.check.cjs
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  CLONE_TIMEOUT_MS,
  CLONE_MAX_BUFFER,
  validateCloneRepoUrl,
  safeRepoDirName,
  messageForCode,
  classifyCloneError,
  pathExists,
  resolveCloneDestination,
  runGitClone,
  safeRemovePartialClone,
} = require("./projectSetup.cjs");

describe("validateCloneRepoUrl", () => {
  it("accepts https/http URLs and scp-like addresses", () => {
    assert.equal(
      validateCloneRepoUrl("https://github.com/example/team-project"),
      "https://github.com/example/team-project",
    );
    assert.equal(
      validateCloneRepoUrl("  https://github.com/example/team-project/  "),
      "https://github.com/example/team-project",
    );
    assert.equal(
      validateCloneRepoUrl("http://example.com/owner/repo.git"),
      "http://example.com/owner/repo.git",
    );
    assert.equal(
      validateCloneRepoUrl("git@github.com:example/team-project.git"),
      "git@github.com:example/team-project.git",
    );
  });

  it("rejects credentials, other protocols, whitespace/control, and long input", () => {
    for (const bad of [
      "",
      "   ",
      "ftp://example.com/repo",
      "file:///tmp/repo",
      "ssh://git@github.com/example/repo",
      "https://user:pass@github.com/example/repo",
      "https://user@github.com/example/repo",
      "https://github.com/example/repo with space",
      "https://github.com/example/repo\u0000",
      "https://github.com/example/repo\n",
      "https://github.com/example/" + "a".repeat(500),
      "not a url",
      null,
      42,
    ]) {
      assert.equal(validateCloneRepoUrl(bad), null, String(bad));
    }
  });
});

describe("safeRepoDirName", () => {
  it("derives basename from https and scp URLs, stripping .git", () => {
    assert.equal(
      safeRepoDirName("https://github.com/example/team-project"),
      "team-project",
    );
    assert.equal(
      safeRepoDirName("https://github.com/example/team-project.git"),
      "team-project",
    );
    assert.equal(
      safeRepoDirName("git@github.com:example/team-project.git"),
      "team-project",
    );
    assert.equal(
      safeRepoDirName("https://git.example.com/group/sub/repo-name/"),
      "repo-name",
    );
  });

  it("sanitizes odd names to a safe single segment and falls back to repo", () => {
    assert.equal(safeRepoDirName("https://example.com/owner/weird$name!"), "weirdname");
    assert.equal(safeRepoDirName("https://example.com/owner/.."), "repo");
    assert.equal(safeRepoDirName("https://example.com/owner/.git"), "repo");
    assert.equal(safeRepoDirName("https://example.com/"), "repo");
    assert.equal(safeRepoDirName("not a url"), "repo");
    const long = safeRepoDirName("https://example.com/owner/" + "a".repeat(200));
    assert.equal(long.length <= 64, true);
    for (const name of [
      safeRepoDirName("https://example.com/owner/weird$name!"),
      safeRepoDirName("https://example.com/owner/.."),
      safeRepoDirName("https://example.com/owner/" + "a".repeat(200)),
    ]) {
      assert.equal(name.includes("/"), false);
      assert.equal(name.includes("\\"), false);
      assert.notEqual(name, ".");
      assert.notEqual(name, "..");
      assert.match(name, /^[A-Za-z0-9._-]+$/);
    }
  });
});

describe("fixed error messages and classification", () => {
  it("returns fixed user-safe messages without echoing input", () => {
    for (const code of [
      "invalid-url",
      "exists",
      "invalid-parent",
      "auth",
      "not-found",
      "network",
      "timeout",
      "git-missing",
      "spawn-failed",
      "unknown",
      "something-else",
    ]) {
      const msg = messageForCode(code);
      assert.equal(typeof msg, "string");
      assert.ok(msg.length > 0);
      assert.equal(msg.includes("https://"), false);
      assert.equal(msg.includes("/home/"), false);
    }
    assert.equal(
      messageForCode("exists"),
      "A folder with that name already exists there. Choose another folder or use “Use existing folder…”.",
    );
  });

  it("classifies git clone failures to fixed codes", () => {
    assert.equal(classifyCloneError({ code: "ENOENT" }, ""), "git-missing");
    assert.equal(
      classifyCloneError({ killed: true, signal: "SIGTERM" }, ""),
      "timeout",
    );
    assert.equal(
      classifyCloneError({ timedOut: true }, ""),
      "timeout",
    );
    assert.equal(
      classifyCloneError({ code: 128 }, "fatal: Authentication failed for 'https://x'"),
      "auth",
    );
    assert.equal(
      classifyCloneError({ code: 128 }, "git@github.com: Permission denied (publickey)."),
      "auth",
    );
    assert.equal(
      classifyCloneError({ code: 128 }, "fatal: repository 'https://x/y' not found"),
      "not-found",
    );
    assert.equal(
      classifyCloneError({ code: 128 }, "fatal: unable to access 'https://x': Could not resolve host: x"),
      "network",
    );
    assert.equal(
      classifyCloneError({ code: 128 }, "some unexpected failure"),
      "unknown",
    );
    assert.equal(
      classifyCloneError({ code: "EACCES" }, ""),
      "spawn-failed",
    );
    assert.equal(
      classifyCloneError({ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" }, ""),
      "unknown",
    );
  });
});

describe("resolveCloneDestination + cleanup", () => {
  function makeTemp() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "crew-projectsetup-"));
    return {
      root,
      cleanup() {
        try {
          fs.rmSync(root, { recursive: true, force: true });
        } catch {}
      },
    };
  }

  it("resolves a fresh destination and rejects existing/missing/non-dir parents", async () => {
    const t = makeTemp();
    try {
      const parent = path.join(t.root, "parent");
      fs.mkdirSync(parent);
      const ok = await resolveCloneDestination(
        parent,
        "https://github.com/example/team-project",
      );
      assert.equal(ok.ok, true);
      assert.equal(path.basename(ok.dest), "team-project");
      assert.equal(path.dirname(ok.dest), parent);
      assert.equal(ok.dirName, "team-project");

      fs.mkdirSync(ok.dest);
      const existsDir = await resolveCloneDestination(
        parent,
        "https://github.com/example/team-project",
      );
      assert.deepEqual(existsDir, { ok: false, code: "exists" });

      fs.writeFileSync(path.join(parent, "file-repo"), "x");
      const existsFile = await resolveCloneDestination(
        parent,
        "https://github.com/example/file-repo",
      );
      assert.deepEqual(existsFile, { ok: false, code: "exists" });

      const missing = await resolveCloneDestination(
        path.join(t.root, "missing"),
        "https://github.com/example/team-project",
      );
      assert.deepEqual(missing, { ok: false, code: "invalid-parent" });

      const parentFile = path.join(t.root, "a-file");
      fs.writeFileSync(parentFile, "x");
      const notDir = await resolveCloneDestination(
        parentFile,
        "https://github.com/example/team-project",
      );
      assert.deepEqual(notDir, { ok: false, code: "invalid-parent" });
    } finally {
      t.cleanup();
    }
  });

  it("runs git clone with fixed argv, no shell, prompt off, and cleans partial dests safely", async () => {
    const t = makeTemp();
    try {
      const parent = path.join(t.root, "parent");
      fs.mkdirSync(parent);
      const dest = path.join(parent, "team-project");
      let captured = null;
      const ok = await runGitClone({
        repoUrl: "https://github.com/example/team-project",
        parentDir: parent,
        dest,
        execFileImpl: (cmd, args, opts, cb) => {
          captured = { cmd, args, opts };
          cb(null, "", "");
        },
      });
      assert.equal(ok.ok, true);
      assert.equal(captured.cmd, "git");
      assert.deepEqual(captured.args, [
        "clone",
        "--",
        "https://github.com/example/team-project",
        dest,
      ]);
      assert.equal(captured.opts.shell, false);
      assert.equal(captured.opts.cwd, parent);
      assert.equal(captured.opts.timeout, CLONE_TIMEOUT_MS);
      assert.equal(captured.opts.maxBuffer, CLONE_MAX_BUFFER);
      assert.equal(captured.opts.env.GIT_TERMINAL_PROMPT, "0");
      assert.equal(captured.opts.windowsHide, true);

      // Failure classification + partial cleanup only when dest didn't exist.
      const failed = await runGitClone({
        repoUrl: "https://github.com/example/team-project",
        parentDir: parent,
        dest,
        execFileImpl: (_cmd, _args, _opts, cb) => {
          fs.mkdirSync(dest, { recursive: true });
          fs.writeFileSync(path.join(dest, "partial"), "x");
          const err = new Error("failed");
          err.code = 128;
          cb(err, "", "fatal: Authentication failed for 'https://user:secret@x'");
        },
      });
      assert.deepEqual(failed, { ok: false, code: "auth" });
      assert.equal(messageForCode(failed.code).includes("secret"), false);
      assert.equal(await pathExists(dest), true);

      // Existing dest must never be removed.
      const removedExisting = await safeRemovePartialClone(dest, true);
      assert.equal(removedExisting, false);
      assert.equal(fs.existsSync(path.join(dest, "partial")), true);

      const removedNew = await safeRemovePartialClone(dest, false);
      assert.equal(removedNew, true);
      assert.equal(await pathExists(dest), false);

      // Missing dest cleanup does not throw.
      const removedMissing = await safeRemovePartialClone(dest, false);
      assert.equal(removedMissing, true);
    } finally {
      t.cleanup();
    }
  });
});
