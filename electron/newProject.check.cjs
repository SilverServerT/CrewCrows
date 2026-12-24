// "New project" against temporary folders and real git. The folder window is
// a stub; no window, profile or real folder is involved.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");

const gitRunner = require("./gitRunner.cjs");
const { createNewProjects, folderNameFor } = require("./newProject.cjs");

const root = fs.realpathSync.native(
  fs.mkdtempSync(path.join(os.tmpdir(), "crew-new-")),
);
const slashed = (file) => file.replaceAll("\\", "/");
const gitConfig = path.join(root, "gitconfig");
const IDENTITY = "[user]\n\tname = Owner\n\temail = owner@example.invalid\n";
// The owner's git config and identity must not leak in.
process.env.GIT_CONFIG_GLOBAL = gitConfig;
process.env.GIT_CONFIG_NOSYSTEM = "1";
for (const key of Object.keys(process.env)) {
  if (/^GIT_(AUTHOR|COMMITTER)_/.test(key)) delete process.env[key];
}

const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

let count = 0;
let dir;
let base;
let userData;
let home;
let picked;
let projects;
let linked;

const make = (over = {}) =>
  createNewProjects({
    userDataDir: () => userData,
    homeDir: () => home,
    pickDirectory: async () => picked,
    introspect: gitRunner.introspect,
    ...over,
  });
const link = (target) => {
  linked.push(target);
  return true;
};
const create = (name, over = {}) => projects.create({ name, link, ...over });
const choose = (folder) => {
  picked = folder;
  return projects.chooseBase();
};
const mkdir = (...parts) => {
  const made = path.join(...parts);
  fs.mkdirSync(made, { recursive: true });
  return made;
};

beforeEach(async () => {
  count += 1;
  dir = mkdir(root, `case-${count}`);
  home = mkdir(dir, "home");
  userData = mkdir(home, ".config", "crewcrows");
  base = mkdir(home, "projects");
  linked = [];
  fs.writeFileSync(gitConfig, IDENTITY);
  projects = make();
  assert.equal((await choose(base)).ok, true);
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

describe("folder names", () => {
  it("derives a safe folder name", () => {
    for (const [name, folder] of [
      ["My Cool App", "My-Cool-App"],
      ["  snake_case.v2  ", "snake_case.v2"],
      ["Café — déjà!", "Cafe-deja"],
      ["..hidden", "hidden"],
      ["-rf", "rf"],
      ["ends...", "ends"],
      ["a 🐦‍⬛ crow", "a-crow"],
      ["x; rm -rf $HOME", "x-rm-rf-HOME"],
      ["console", "console"],
    ]) {
      assert.deepEqual(folderNameFor(name), { ok: true, folder }, name);
    }
  });

  it("refuses names that give no safe folder", () => {
    for (const name of [
      undefined, null, 7, {}, "", "   ", ".", "..", "...", "---", "🐦",
      "a/b", "a\\b", "../up", "/etc", "a\nb", "a\u0000b", "x".repeat(65),
      "con", "CON", "nul.txt", "Com1", "lpt9.tar.gz", "aux.", "prn",
    ]) {
      const result = folderNameFor(name);
      assert.equal(result.ok, false, JSON.stringify(name));
      assert.ok(result.error, JSON.stringify(name));
    }
    assert.equal(folderNameFor("x".repeat(64)).ok, true);
  });
});

describe("base folder", () => {
  const stored = () => path.join(userData, "newproject.json");

  it("is remembered, and only its name is shown", async () => {
    const preview = await make().preview("My App");
    assert.deepEqual(preview, {
      ok: true,
      baseName: "projects",
      folderName: "My-App",
      nameError: null,
      baseError: null,
    });
    assert.ok(!JSON.stringify(preview).includes(dir));
  });

  it("stays unset until one is chosen", async () => {
    fs.rmSync(stored());
    assert.equal((await projects.preview("a")).baseName, null);
    assert.deepEqual(await choose(null), { ok: true, cancelled: true });
    assert.equal((await create("a")).code, "no-base");
    assert.deepEqual(fs.readdirSync(base), []);
  });

  it("stores the real folder behind a link", async () => {
    const alias = path.join(dir, "alias");
    fs.symlinkSync(base, alias, "junction");
    assert.equal((await choose(alias)).ok, true);
    assert.equal(JSON.parse(fs.readFileSync(stored(), "utf8")).base, base);
  });

  it("refuses root, home, Crew's data and its parents, and repos", async () => {
    const repo = mkdir(home, "repo");
    git(repo, "init", "--quiet");
    const worktree = mkdir(home, "worktree");
    fs.writeFileSync(path.join(worktree, ".git"), "gitdir: elsewhere\n");
    const file = path.join(dir, "file");
    fs.writeFileSync(file, "");
    const before = fs.readFileSync(stored(), "utf8");
    for (const [folder, code] of [
      [path.parse(dir).root, "base-root"],
      [home, "base-home"],
      [userData, "base-app-data"],
      [path.dirname(userData), "base-app-data"],
      [mkdir(userData, "inside"), "base-app-data"],
      [dir, "base-app-data"],
      [repo, "base-in-repo"],
      [mkdir(repo, "deep", "er"), "base-in-repo"],
      [worktree, "base-in-repo"],
      [file, "base-missing"],
      [path.join(dir, "missing"), "base-missing"],
    ]) {
      const result = await choose(folder);
      assert.equal(result.code, code, folder);
      assert.ok(result.error && !result.error.includes(dir), folder);
    }
    assert.match((await choose(home)).error, /projects folder/);
    assert.equal(fs.readFileSync(stored(), "utf8"), before);
  });

  it("is checked again at each use", async () => {
    const moved = path.join(dir, "moved");
    fs.renameSync(base, moved);
    assert.equal((await create("a")).code, "base-missing");
    assert.equal((await projects.preview("a")).baseName, null);
    fs.symlinkSync(moved, base, "junction");
    assert.equal((await create("a")).code, "base-changed");
    assert.ok((await projects.preview("a")).baseError);
    assert.deepEqual(fs.readdirSync(moved), []);
    fs.rmSync(base);
    fs.renameSync(moved, base);
    git(home, "init", "--quiet");
    assert.equal((await create("a")).code, "base-in-repo");
    assert.deepEqual(fs.readdirSync(base), []);
  });

  it("does not trust an edited setting", async () => {
    for (const value of ['{"base":"relative"}', '{"base":7}', "[]", "{"]) {
      fs.writeFileSync(stored(), value);
      assert.equal((await create("a")).code, "no-base", value);
    }
  });
});

describe("create", () => {
  const target = () => path.join(base, "My-App");

  it("makes one commit on main with no remote, and links it", async () => {
    const result = await create("My App");
    assert.equal(result.ok, true, result.error);
    assert.equal(result.status.name, "My-App");
    assert.equal(result.status.branch, "main");
    assert.equal(result.status.dirty, false);
    assert.match(result.status.head, /^[0-9a-f]{12}$/);
    assert.deepEqual(linked, [target()]);
    assert.equal(git(target(), "rev-list", "--count", "HEAD"), "1");
    assert.equal(git(target(), "remote"), "");
    assert.equal(git(target(), "ls-files"), ".gitignore\nREADME.md");
    assert.equal(git(target(), "log", "-1", "--format=%an <%ae>"), "Owner <owner@example.invalid>");
    assert.equal(fs.readFileSync(path.join(target(), "README.md"), "utf8"), "# My App\n");
    assert.ok(!fs.existsSync(path.join(base, ".git")));
    const ignored = [
      ".env", ".env.local", "key.pem", "a.key", "node_modules/x.js",
      "dist/x.js", "build/x.js", "out.log", "web/node_modules/x.js",
    ];
    for (const file of ignored) {
      mkdir(target(), path.dirname(file));
      fs.writeFileSync(path.join(target(), file), "x");
    }
    assert.equal(git(target(), "status", "--porcelain"), "");
  });

  it("uses a neutral identity when none is set, without writing config", async () => {
    fs.writeFileSync(gitConfig, "");
    const result = await create("My App");
    assert.equal(result.ok, true, result.error);
    assert.equal(git(target(), "log", "-1", "--format=%an <%ae> %cn"), "Crew <crew@localhost> Crew");
    assert.equal(fs.readFileSync(gitConfig, "utf8"), "");
    assert.doesNotMatch(fs.readFileSync(path.join(target(), ".git", "config"), "utf8"), /\[user\]/);
  });

  it("keeps the half of the identity that is set", async () => {
    fs.writeFileSync(gitConfig, "[user]\n\tname = Owner\n");
    assert.equal((await create("My App")).ok, true);
    assert.equal(git(target(), "log", "-1", "--format=%an <%ae>"), "Owner <crew@localhost>");
  });

  it("ignores templates, hooks, signing and global ignores", async () => {
    const template = mkdir(dir, "template");
    fs.writeFileSync(path.join(template, "planted"), "x");
    const ran = path.join(dir, "ran");
    const hooks = mkdir(template, "hooks");
    for (const name of ["pre-commit", "commit-msg", "post-commit", "reference-transaction"]) {
      fs.writeFileSync(path.join(hooks, name), `#!/bin/sh\necho ${name} >> "${slashed(ran)}"\nexit 1\n`, { mode: 0o755 });
    }
    const excludes = path.join(dir, "excludes");
    fs.writeFileSync(excludes, "*.md\n.gitignore\n");
    fs.writeFileSync(
      gitConfig,
      `${IDENTITY}[init]\n\ttemplateDir = ${slashed(template)}\n\tdefaultBranch = trunk\n[core]\n\thooksPath = ${slashed(hooks)}\n\texcludesFile = ${slashed(excludes)}\n[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = false\n`,
    );
    process.env.GIT_TEMPLATE_DIR = template;
    try {
      const result = await create("My App");
      assert.equal(result.ok, true, result.error);
      assert.equal(result.status.branch, "main");
    } finally {
      delete process.env.GIT_TEMPLATE_DIR;
    }
    assert.ok(!fs.existsSync(ran));
    assert.ok(!fs.existsSync(path.join(target(), ".git", "planted")));
    assert.ok(!fs.existsSync(path.join(target(), ".git", "hooks")));
  });

  it("is not redirected by git variables of the environment", async () => {
    const other = mkdir(dir, "other");
    git(other, "init", "--quiet");
    process.env.GIT_DIR = path.join(other, ".git");
    let result;
    try {
      result = await create("My App", { link: () => true });
    } finally {
      delete process.env.GIT_DIR;
    }
    assert.equal(result.ok, true, result.error);
    assert.ok(fs.existsSync(path.join(target(), ".git", "HEAD")));
  });

  it("never touches an existing file, folder or link", async () => {
    mkdir(base, "Folder");
    fs.writeFileSync(path.join(base, "Folder", "keep"), "mine");
    fs.writeFileSync(path.join(base, "File"), "mine");
    fs.symlinkSync(path.join(dir, "nowhere"), path.join(base, "Link"), "junction");
    for (const name of ["Folder", "File", "Link"]) {
      const result = await create(name);
      assert.equal(result.code, "exists", name);
      assert.match(result.error, /already exists/);
    }
    assert.deepEqual(fs.readdirSync(path.join(base, "Folder")), ["keep"]);
    assert.equal(fs.readFileSync(path.join(base, "File"), "utf8"), "mine");
    assert.ok(!fs.existsSync(path.join(dir, "nowhere")));
    assert.deepEqual(linked, []);
  });

  it("refuses a bad name without making anything", async () => {
    for (const name of ["..", "a/b", "nul"]) {
      assert.equal((await create(name)).ok, false);
    }
    assert.deepEqual(fs.readdirSync(base), []);
  });

  it("removes what it made when a later step fails", async () => {
    const boom = () => {
      throw new Error(`secret ${dir}`);
    };
    for (const over of [{ link: () => false }, { link: boom }]) {
      const result = await create("My App", over);
      assert.equal(result.ok, false);
      assert.ok(result.error && !result.error.includes(dir));
      assert.deepEqual(fs.readdirSync(base), []);
    }
    projects = make({ introspect: async () => boom() });
    assert.equal((await create("My App")).ok, false);
    assert.deepEqual(fs.readdirSync(base), []);
  });

  it("removes the folder when git is missing", async () => {
    const saved = process.env.PATH;
    process.env.PATH = path.join(dir, "no-bin");
    let result;
    try {
      result = await create("My App");
    } finally {
      process.env.PATH = saved;
    }
    assert.equal(result.code, "git-missing");
    assert.deepEqual(fs.readdirSync(base), []);
  });

  it("keeps a folder that holds something it did not make", async () => {
    const result = await create("My App", {
      link: (made) => {
        fs.writeFileSync(path.join(made, "theirs"), "x");
        return false;
      },
    });
    assert.equal(result.ok, false);
    assert.equal(fs.readFileSync(path.join(target(), "theirs"), "utf8"), "x");
  });
});
