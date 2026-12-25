const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isSecretPath, isWindowsAlias } = require("./secretFiles.cjs");
const { readFile, writeFile, listFiles } = require("./buildRoom.cjs");

function withRepo(run) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "crew-secret-"));
  try {
    run(repo);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}
const put = (repo, rel, text = "x") => {
  const file = path.join(repo, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

test("common secret files are recognised at any depth and in any case", () => {
  for (const rel of [
    ".env", ".env.local", "app/.ENV.production", "certs/server.pem", "id_rsa",
    ".npmrc", ".aws/credentials", "sub/.aws", "credentials-prod.json",
    ".git-credentials", "infra/prod.tfvars", ".claude/settings.local.json",
    "server.pem.", "server.pem::$DATA",
  ]) {
    assert.equal(isSecretPath(rel), true, rel);
  }
});

test("ordinary files and example env files stay available", () => {
  for (const rel of [
    "", "src/env.ts", ".env.example", "app/.env.sample", ".env.template",
    "src/keyboard.key.ts", "docs/credentials.md", ".claude/settings.json",
    "environment.json",
  ]) {
    assert.equal(isSecretPath(rel), false, rel);
  }
});

test("agents can't read secret files, also not through a link", () => {
  withRepo((repo) => {
    put(repo, ".env.local", "PASSWORD=made-up");
    put(repo, ".aws/config");
    put(repo, "docs/a.md", "hello");
    fs.symlinkSync("../.env.local", path.join(repo, "docs/link.txt"));
    fs.symlinkSync(".aws", path.join(repo, "cloud"));
    for (const rel of [".env.local", "docs/link.txt", "cloud/config"]) {
      const out = readFile(repo, rel);
      assert.equal(out.ok, false, rel);
      assert.equal(out.code, "secret-file", rel);
      assert.equal(JSON.stringify(out).includes("made-up"), false);
    }
    assert.equal(listFiles(repo, "cloud").code, "secret-file");
    assert.equal(readFile(repo, "docs/a.md").text, "hello");
  });
});

test("agents can't write secret files, also not through a link", () => {
  withRepo((repo) => {
    put(repo, ".env", "keep");
    fs.mkdirSync(path.join(repo, ".aws"));
    fs.symlinkSync(".env", path.join(repo, "notes.txt"));
    fs.symlinkSync(".aws", path.join(repo, "cloud"));
    fs.mkdirSync(path.join(repo, ".claude"));
    fs.symlinkSync(".claude", path.join(repo, "cfg"));
    for (const rel of [
      ".env", ".env.new", "notes.txt", "cloud/config",
      "cfg/settings.local.json",
    ]) {
      assert.equal(writeFile(repo, rel, "changed").code, "secret-file", rel);
    }
    assert.equal(fs.readFileSync(path.join(repo, ".env"), "utf8"), "keep");
    assert.equal(writeFile(repo, ".env.example", "A=").ok, true);
  });
});

test("agents can read installed packages but not change them", () => {
  withRepo((repo) => {
    put(repo, "node_modules/tool/index.js", "keep");
    put(repo, "app/node_modules/tool/index.js", "keep");
    fs.symlinkSync("node_modules/tool", path.join(repo, "tool"));
    for (const rel of [
      "node_modules/tool/index.js", "node_modules/new/index.js",
      "app/node_modules/tool/index.js", "Node_Modules/x.js", "tool/index.js",
    ]) {
      assert.equal(writeFile(repo, rel, "changed").code, "installed-package", rel);
    }
    assert.equal(readFile(repo, "node_modules/tool/index.js").text, "keep");
  });
});

test("other Windows names for a hidden file are recognised", () => {
  for (const name of ["ENV~1.LOC", "GIT~1", "NODE_M~1", ".git.", "node_modules ", "a::$DATA"]) {
    assert.equal(isWindowsAlias(name), true, name);
  }
  for (const name of [".env", "notes~", "a.b.ts", "node_modules", "~tmp"]) {
    assert.equal(isWindowsAlias(name), false, name);
  }
});
