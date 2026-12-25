// Checks for buildRoom.cjs — run with: node --test electron/buildRoom.check.cjs
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  MAX_READ_BYTES,
  MAX_WRITE_BYTES,
  MAX_LIST_ENTRIES,
  resolveSafePath,
  listFiles,
  readFile,
  writeFile,
  runBuild,
  resolveOutputDir,
  messageForCode,
} = require("./buildRoom.cjs");

function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "crew-buildroom-"));
  const repo = path.join(root, "repo");
  fs.mkdirSync(repo);
  return {
    root,
    repo,
    cleanup() {
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } catch {
        // best effort
      }
    },
  };
}

function withRepo(t, fn) {
  const ctx = makeRepo();
  try {
    return fn(ctx);
  } finally {
    ctx.cleanup();
  }
}

describe("listFiles", () => {
  it("lists sorted immediate entries with repo-relative paths", (t) => {
    withRepo(t, ({ repo }) => {
      fs.mkdirSync(path.join(repo, "src"));
      fs.writeFileSync(path.join(repo, "src", "a.ts"), "a");
      fs.writeFileSync(path.join(repo, "README.md"), "hi");
      fs.mkdirSync(path.join(repo, ".git"));
      fs.writeFileSync(path.join(repo, ".git", "HEAD"), "ref");
      fs.mkdirSync(path.join(repo, "node_modules"));
      fs.writeFileSync(path.join(repo, "node_modules", "x.js"), "x");
      const root = listFiles(repo);
      assert.equal(root.ok, true);
      assert.equal(root.path, "");
      assert.equal(root.truncated, false);
      assert.deepEqual(root.entries, [
        { path: "README.md", type: "file" },
        { path: "src", type: "dir" },
      ]);
      const sub = listFiles(repo, "src");
      assert.equal(sub.ok, true);
      assert.equal(sub.path, "src");
      assert.deepEqual(sub.entries, [{ path: "src/a.ts", type: "file" }]);
    });
  });

  it("caps entries and sets truncated", (t) => {
    withRepo(t, ({ repo }) => {
      for (let i = 0; i < MAX_LIST_ENTRIES + 5; i += 1) {
        fs.writeFileSync(
          path.join(repo, `f${String(i).padStart(3, "0")}.txt`),
          "x",
        );
      }
      const out = listFiles(repo);
      assert.equal(out.ok, true);
      assert.equal(out.entries.length, MAX_LIST_ENTRIES);
      assert.equal(out.truncated, true);
      assert.equal(out.entries[0].path, "f000.txt");
    });
  });

  it("rejects traversal and non-directory targets", (t) => {
    withRepo(t, ({ repo }) => {
      fs.writeFileSync(path.join(repo, "a.txt"), "a");
      const bad = listFiles(repo, "../");
      assert.equal(bad.ok, false);
      assert.equal(bad.code, "invalid-path");
      const file = listFiles(repo, "a.txt");
      assert.equal(file.ok, false);
      assert.equal(file.code, "not-directory");
      const escape = listFiles(repo, "../outside");
      assert.equal(escape.ok, false);
    });
  });
});

describe("readFile", () => {
  it("reads text and reports bytes", (t) => {
    withRepo(t, ({ repo }) => {
      fs.writeFileSync(path.join(repo, "hello.txt"), "hello world");
      const out = readFile(repo, "hello.txt");
      assert.deepEqual(out, {
        ok: true,
        path: "hello.txt",
        text: "hello world",
        bytes: 11,
        truncated: false,
      });
    });
  });

  it("rejects directories and binaries", (t) => {
    withRepo(t, ({ repo }) => {
      fs.mkdirSync(path.join(repo, "dir"));
      const dir = readFile(repo, "dir");
      assert.equal(dir.ok, false);
      assert.equal(dir.code, "is-directory");
      fs.writeFileSync(
        path.join(repo, "bin.dat"),
        Buffer.from([0x61, 0x00, 0x62]),
      );
      const bin = readFile(repo, "bin.dat");
      assert.equal(bin.ok, false);
      assert.equal(bin.code, "binary");
    });
  });

  it("reads a capped prefix and reports truncated", (t) => {
    withRepo(t, ({ repo }) => {
      const content = "a".repeat(MAX_READ_BYTES + 100);
      fs.writeFileSync(path.join(repo, "big.txt"), content);
      const out = readFile(repo, "big.txt");
      assert.equal(out.ok, true);
      assert.equal(out.text.length, MAX_READ_BYTES);
      assert.equal(out.bytes, MAX_READ_BYTES + 100);
      assert.equal(out.truncated, true);
    });
  });

  it("rejects traversal, absolute, backslash, .git, NUL, and missing", (t) => {
    withRepo(t, ({ repo }) => {
      for (const rel of [
        "../x",
        "/etc/passwd",
        "a\\b",
        ".git/config",
        "a\0b",
        "./a",
      ]) {
        const out = readFile(repo, rel);
        assert.equal(out.ok, false, rel);
        assert.equal(out.code, "invalid-path", rel);
      }
      const missing = readFile(repo, "nope.txt");
      assert.equal(missing.ok, false);
      assert.equal(missing.code, "not-found");
    });
  });

  it("rejects symlink escape", (t) => {
    withRepo(t, ({ root, repo }) => {
      fs.writeFileSync(path.join(root, "secret.txt"), "secret");
      fs.symlinkSync(path.join(root, "secret.txt"), path.join(repo, "link.txt"));
      const out = readFile(repo, "link.txt");
      assert.equal(out.ok, false);
      assert.equal(out.code, "path-escape");
      assert.equal(out.error.includes(root), false);
    });
  });
});

describe("writeFile", () => {
  it("creates parent dirs and writes atomically", (t) => {
    withRepo(t, ({ repo }) => {
      const out = writeFile(repo, "src/new/file.txt", "payload");
      assert.deepEqual(out, {
        ok: true,
        path: "src/new/file.txt",
        bytes: 7,
      });
      assert.equal(
        fs.readFileSync(path.join(repo, "src", "new", "file.txt"), "utf8"),
        "payload",
      );
      const overwrite = writeFile(repo, "src/new/file.txt", "next");
      assert.equal(overwrite.ok, true);
      assert.equal(
        fs.readFileSync(path.join(repo, "src", "new", "file.txt"), "utf8"),
        "next",
      );
      // no leftover temp files
      const names = fs.readdirSync(path.join(repo, "src", "new"));
      assert.deepEqual(names, ["file.txt"]);
    });
  });

  it("rejects oversized or non-string text", (t) => {
    withRepo(t, ({ repo }) => {
      const big = writeFile(repo, "big.txt", "a".repeat(MAX_WRITE_BYTES + 1));
      assert.equal(big.ok, false);
      assert.equal(big.code, "too-large");
      const nonString = writeFile(repo, "x.txt", 42);
      assert.equal(nonString.ok, false);
      assert.equal(nonString.code, "invalid-text");
      const exact = writeFile(repo, "ok.txt", "a".repeat(MAX_WRITE_BYTES));
      assert.equal(exact.ok, true);
      assert.equal(exact.bytes, MAX_WRITE_BYTES);
    });
  });

  it("rejects bad paths and directories", (t) => {
    withRepo(t, ({ repo }) => {
      fs.mkdirSync(path.join(repo, "dir"));
      for (const rel of ["../escape.txt", "/tmp/x", ".git/hooks/x", "a\\b"]) {
        const out = writeFile(repo, rel, "x");
        assert.equal(out.ok, false, rel);
        assert.equal(out.code, "invalid-path", rel);
      }
      const dir = writeFile(repo, "dir", "x");
      assert.equal(dir.ok, false);
      assert.equal(dir.code, "is-directory");
    });
  });

  it("rejects symlink directory/file escape", (t) => {
    withRepo(t, ({ root, repo }) => {
      const outside = path.join(root, "outside");
      fs.mkdirSync(outside);
      fs.symlinkSync(outside, path.join(repo, "out"));
      const viaDir = writeFile(repo, "out/evil.txt", "nope");
      assert.equal(viaDir.ok, false);
      assert.equal(viaDir.code, "path-escape");
      assert.equal(fs.existsSync(path.join(outside, "evil.txt")), false);

      fs.writeFileSync(path.join(root, "target.txt"), "keep");
      fs.symlinkSync(
        path.join(root, "target.txt"),
        path.join(repo, "target-link.txt"),
      );
      const viaFile = writeFile(repo, "target-link.txt", "changed");
      assert.equal(viaFile.ok, false);
      assert.equal(viaFile.code, "path-escape");
      assert.equal(fs.readFileSync(path.join(root, "target.txt"), "utf8"), "keep");
    });
  });

  it("resolveSafePath returns paths without throwing on valid input", (t) => {
    withRepo(t, ({ repo }) => {
      fs.writeFileSync(path.join(repo, "a.txt"), "a");
      const resolved = resolveSafePath(repo, "a.txt", { mustExist: true });
      assert.equal(resolved, fs.realpathSync(path.join(repo, "a.txt")));
      assert.throws(
        () => resolveSafePath(repo, "../x", { allowRoot: true }),
        (err) => err && err.code === "invalid-path",
      );
      assert.throws(
        () => resolveSafePath(path.join(repo, "missing-repo"), "", {}),
        (err) => err && err.code === "invalid-repo",
      );
    });
  });
});

describe("runBuild", () => {
  it("runs argv without a shell and returns passed", async () => {
    const ctx = makeRepo();
    try {
      const out = await runBuild(ctx.repo, [
        process.execPath,
        "-e",
        "console.log('built')",
      ]);
      assert.equal(out.ok, true);
      assert.equal(out.passed, true);
      assert.equal(out.exitCode, 0);
      assert.equal(out.timedOut, false);
      assert.equal(typeof out.durationMs, "number");
      assert.match(out.output, /built/);
      assert.equal(out.truncated, false);
      assert.equal(out.output.includes(ctx.repo), false);
      // CI=1 is injected
      const ci = await runBuild(ctx.repo, [
        process.execPath,
        "-e",
        "console.log(process.env.CI)",
      ]);
      assert.equal(ci.ok, true);
      assert.match(ci.output, /1/);
    } finally {
      ctx.cleanup();
    }
  });

  it("gives the command no keys or tokens of this computer", async () => {
    const ctx = makeRepo();
    process.env.CREW_CHECK_API_TOKEN = "check-value";
    process.env.CREW_CHECK_PLAIN = "plain-value";
    try {
      const out = await runBuild(ctx.repo, [
        process.execPath,
        "-e",
        "console.log(process.env.CREW_CHECK_API_TOKEN, process.env.CREW_CHECK_PLAIN)",
      ]);
      assert.match(out.output, /undefined plain-value/);
    } finally {
      delete process.env.CREW_CHECK_API_TOKEN;
      delete process.env.CREW_CHECK_PLAIN;
      ctx.cleanup();
    }
  });

  it("reports failure exit codes", async () => {
    const ctx = makeRepo();
    try {
      const out = await runBuild(ctx.repo, [
        process.execPath,
        "-e",
        "process.exit(3)",
      ]);
      assert.equal(out.ok, true);
      assert.equal(out.passed, false);
      assert.equal(out.exitCode, 3);
      assert.equal(out.timedOut, false);
    } finally {
      ctx.cleanup();
    }
  });

  it("times out and marks timedOut", async () => {
    const ctx = makeRepo();
    try {
      const out = await runBuild(
        ctx.repo,
        [process.execPath, "-e", "setTimeout(() => {}, 5000)"],
        { timeoutMs: 120 },
      );
      assert.equal(out.ok, true);
      assert.equal(out.passed, false);
      assert.equal(out.timedOut, true);
      assert.equal(out.exitCode, null);
    } finally {
      ctx.cleanup();
    }
  });

  it("strips ANSI and caps output tail", async () => {
    const ctx = makeRepo();
    try {
      const out = await runBuild(ctx.repo, [
        process.execPath,
        "-e",
        "process.stdout.write('\\u001b[31mred\\u001b[0m' + 'x'.repeat(5000))",
      ]);
      assert.equal(out.ok, true);
      assert.equal(out.truncated, true);
      assert.equal(out.output.length, 4000);
      assert.equal(out.output.includes("\u001b"), false);
    } finally {
      ctx.cleanup();
    }
  });

  it("validates argv and rejects spawn failures", async () => {
    const ctx = makeRepo();
    try {
      for (const argv of [
        null,
        [],
        "echo hi",
        [""],
        ["node", "line\nbreak"],
        ["node", "a\0b"],
        ["x".repeat(257)],
        Array.from({ length: 17 }, () => "a"),
        [123],
      ]) {
        const out = await runBuild(ctx.repo, argv);
        assert.equal(out.ok, false);
        assert.equal(out.code, "invalid-argv");
      }
      const missing = await runBuild(ctx.repo, [
        "definitely-not-a-real-command-xyz",
      ]);
      assert.equal(missing.ok, false);
      assert.equal(missing.code, "spawn-failed");
      assert.equal(missing.error.includes(ctx.repo), false);
      const badRepo = await runBuild(
        path.join(ctx.root, "no-repo"),
        [process.execPath, "-e", "0"],
      );
      assert.equal(badRepo.ok, false);
      assert.equal(badRepo.code, "invalid-repo");
    } finally {
      ctx.cleanup();
    }
  });
});

describe("resolveOutputDir", () => {
  it("resolves an existing relative folder inside the repo", (t) => {
    withRepo(t, ({ repo }) => {
      fs.mkdirSync(path.join(repo, "dist"));
      const out = resolveOutputDir(repo, "dist");
      assert.equal(out.ok, true);
      assert.equal(out.dir, fs.realpathSync(path.join(repo, "dist")));
    });
  });

  it("rejects invalid, missing, file, and symlink-escape dirs", (t) => {
    withRepo(t, ({ root, repo }) => {
      fs.writeFileSync(path.join(repo, "file.txt"), "x");
      fs.mkdirSync(path.join(root, "outside"));
      fs.symlinkSync(path.join(root, "outside"), path.join(repo, "out"));
      for (const dir of ["", "/tmp", "../outside", ".git", "missing", "file.txt"]) {
        const out = resolveOutputDir(repo, dir);
        assert.equal(out.ok, false, dir);
        assert.equal(typeof out.code, "string", dir);
      }
      const symlink = resolveOutputDir(repo, "out");
      assert.equal(symlink.ok, false);
      assert.equal(symlink.code, "invalid-output-dir");
      const missing = resolveOutputDir(repo, "missing");
      assert.equal(missing.code, "output-not-found");
      const file = resolveOutputDir(repo, "file.txt");
      assert.equal(file.code, "output-not-dir");
    });
  });
});

describe("messageForCode", () => {
  it("returns fixed safe messages", (t) => {
    withRepo(t, ({ root }) => {
      for (const code of [
        "invalid-path",
        "path-escape",
        "not-found",
        "binary",
        "invalid-argv",
        "spawn-failed",
        "invalid-output-dir",
        "unknown-code",
      ]) {
        const msg = messageForCode(code);
        assert.equal(typeof msg, "string");
        assert.ok(msg.length > 0);
        assert.equal(msg.includes(root), false);
      }
      assert.notEqual(
        messageForCode("invalid-path"),
        messageForCode("path-escape"),
      );
    });
  });
});

describe("symlink to .git write guard", () => {
  it("rejects writing through a directory symlink that points at .git", (t) => {
    withRepo(t, ({ repo }) => {
      fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
      fs.writeFileSync(path.join(repo, ".git", "config"), "[core]\n");
      fs.symlinkSync(path.join(repo, ".git"), path.join(repo, "meta"));
      const direct = writeFile(repo, ".git/config", "pwned");
      assert.equal(direct.ok, false);
      assert.equal(direct.code, "invalid-path");
      const viaLink = writeFile(repo, "meta/config", "pwned");
      assert.equal(viaLink.ok, false);
      assert.equal(viaLink.code, "invalid-path");
      const readViaLink = readFile(repo, "meta/config");
      assert.equal(readViaLink.ok, false);
      assert.equal(readViaLink.code, "invalid-path");
      assert.equal(
        fs.readFileSync(path.join(repo, ".git", "config"), "utf8"),
        "[core]\n",
      );
      // Directory symlink to .git with a nested new file path is also blocked.
      fs.unlinkSync(path.join(repo, "meta"));
      fs.symlinkSync(path.join(repo, ".git"), path.join(repo, "meta"));
      const nested = writeFile(repo, "meta/new/config", "pwned");
      assert.equal(nested.ok, false);
      assert.equal(fs.existsSync(path.join(repo, ".git", "new", "config")), false);

      // Chat-image push path: `.crewcrows` or `.crewcrows/images` symlinked
      // into .git is rejected for writes (and mkdir is never reached).
      fs.symlinkSync(path.join(repo, ".git"), path.join(repo, ".crewcrows"));
      assert.throws(
        () =>
          resolveSafePath(repo, ".crewcrows/images/pic.png", {
            forWrite: true,
          }),
        /path isn't allowed|invalid-path|path-escape/,
      );
      assert.equal(fs.existsSync(path.join(repo, ".git", "images")), false);

      fs.unlinkSync(path.join(repo, ".crewcrows"));
      fs.mkdirSync(path.join(repo, ".crewcrows"));
      fs.symlinkSync(
        path.join(repo, ".git"),
        path.join(repo, ".crewcrows", "images"),
      );
      assert.throws(
        () =>
          resolveSafePath(repo, ".crewcrows/images/pic.png", {
            forWrite: true,
          }),
        /path isn't allowed|invalid-path|path-escape/,
      );
      assert.equal(fs.existsSync(path.join(repo, ".git", "pic.png")), false);
    });
  });

  it("still allows normal files and symlinks inside the repo (not .git)", (t) => {
    withRepo(t, ({ repo }) => {
      fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
      fs.writeFileSync(path.join(repo, "real.txt"), "old");
      fs.symlinkSync(path.join(repo, "real.txt"), path.join(repo, "alias.txt"));
      const out = writeFile(repo, "alias.txt", "new");
      assert.equal(out.ok, true);
      const normal = writeFile(repo, "notes/new.txt", "hello");
      assert.equal(normal.ok, true);
      assert.equal(readFile(repo, "notes/new.txt").text, "hello");
    });
  });
});
