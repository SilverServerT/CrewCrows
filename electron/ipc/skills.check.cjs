// node --test electron/ipc/skills.check.cjs
// Runs the skill library channels with a stub Electron and a stub server in
// a temp folder; nothing goes over the network.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const skillLibrary = require("../skillLibrary.cjs");

const TOKEN = "secret-token-123";
const SHA = "a".repeat(40);
const GITEA = { provider: "gitea", giteaBase: "https://git.example.com" };
const REPO = { enabled: true, repo: "owner/skills" };
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "crew-skills-"));
const configFile = path.join(userData, "skilllibrary.json");
const cacheFile = path.join(userData, "skilllibrary-cache.json");
const load = Module._load;
const { syncSkillLibrary, readSkillContent } = skillLibrary;
const { warn } = console;
let handlers;
let encryption;
let requests;
let logs;

const electron = {
  app: { getPath: () => userData },
  safeStorage: {
    isEncryptionAvailable: () => encryption,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (plain) => Buffer.from([...plain].reverse().join("")),
    decryptString: (buf) => [...buf.toString()].reverse().join(""),
  },
};
const call = (name, ...args) => handlers.get(name)({}, ...args);
const config = () => JSON.parse(fs.readFileSync(configFile, "utf8"));
// Windows has no such file modes; the profile folder protects the files there.
const assertPrivate = (file) => {
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
};
const noToken = (value) => {
  const text = JSON.stringify(value);
  assert.equal(text.includes(TOKEN), false);
  assert.equal(/tokenSealed/.test(text), false);
  assert.equal(text.includes(electron.safeStorage.encryptString(TOKEN).toString("base64")), false);
};

let registerSkillsIpc;
before(() => {
  Module._load = function (name, ...rest) {
    return name === "electron" ? electron : load.call(this, name, ...rest);
  };
  ({ registerSkillsIpc } = require("./skills.cjs"));
});

beforeEach(() => {
  for (const name of fs.readdirSync(userData)) fs.rmSync(path.join(userData, name));
  encryption = true;
  requests = [];
  logs = [];
  console.warn = (...args) => logs.push(args.join(" "));
  skillLibrary.syncSkillLibrary = async (request) => {
    requests.push(request);
    return {
      ok: true,
      commitSha: SHA,
      syncedAt: 5,
      skills: [
        {
          name: "Review",
          category: "code",
          description: "Reviews code",
          path: "skills/code/review/SKILL.md",
          files: [],
        },
      ],
    };
  };
  skillLibrary.readSkillContent = async (request) => {
    requests.push(request);
    return { ok: true, text: "Read it twice.", truncated: false };
  };
  handlers = new Map();
  registerSkillsIpc({
    ipcHandle: (name, fn) => {
      assert.equal(handlers.has(name), false);
      handlers.set(name, fn);
    },
  });
});

after(() => {
  Module._load = load;
  console.warn = warn;
  Object.assign(skillLibrary, { syncSkillLibrary, readSkillContent });
  fs.rmSync(userData, { recursive: true, force: true });
});

describe("skill library settings", () => {
  it("registers every channel", () => {
    assert.deepEqual([...handlers.keys()].sort(), [
      "skills:get",
      "skills:read",
      "skills:save",
      "skills:sync",
    ]);
  });

  it("keeps the token sealed on disk and away from the renderer", async () => {
    const saved = call("skills:save", { ...REPO, token: TOKEN });
    assert.equal(saved.ok, true);
    assert.equal(saved.status.hasToken, true);
    assert.equal(fs.readFileSync(configFile, "utf8").includes(TOKEN), false);
    assertPrivate(configFile);
    const synced = await call("skills:sync");
    const read = await call("skills:read", "review");
    assert.deepEqual(requests.map((request) => request.token), [TOKEN, TOKEN]);
    assertPrivate(cacheFile);
    for (const answer of [saved, synced, read, call("skills:get")]) noToken(answer);
  });

  it("keeps the token for the same server, drops it for another one", () => {
    call("skills:save", { ...REPO, token: TOKEN });
    assert.equal(call("skills:save", { ...REPO, branch: "next" }).status.hasToken, true);
    assert.equal(call("skills:save", { ...REPO, ...GITEA }).status.hasToken, false);
    assert.equal(config().tokenSealed, undefined);
    call("skills:save", { ...REPO, ...GITEA, token: TOKEN });
    const moved = { ...REPO, ...GITEA, giteaBase: "https://other.example.com" };
    assert.equal(call("skills:save", moved).status.hasToken, false);
    call("skills:save", { ...moved, token: TOKEN });
    assert.equal(call("skills:save", { ...moved, clearToken: true }).status.hasToken, false);
  });

  it("refuses bad settings and leaves the saved ones alone", () => {
    call("skills:save", { ...REPO, token: TOKEN });
    const before = config();
    const bad = [
      { ...REPO, provider: "gitlab" },
      { ...REPO, provider: "gitea" },
      { ...REPO, ...GITEA, giteaBase: "ftp://git.example.com" },
      { enabled: true, repo: "" },
      { ...REPO, repo: "owner/../skills" },
      { ...REPO, branch: "../main" },
      { ...REPO, token: "two words" },
    ];
    for (const args of bad) {
      const result = call("skills:save", args);
      assert.equal(result.ok, false, JSON.stringify(args));
      assert.equal(typeof result.error, "string");
      assert.equal(result.status.repo, "owner/skills");
    }
    assert.deepEqual(config(), before);
  });

  it("refuses a token when it cannot be sealed", () => {
    encryption = false;
    const result = call("skills:save", { ...REPO, token: TOKEN });
    assert.match(result.error, /^Secure token storage isn't available/);
    assert.equal(fs.existsSync(configFile), false);
  });
});

describe("skill library sync and read", () => {
  it("refuses bad names before any request", async () => {
    call("skills:save", REPO);
    for (const name of [undefined, 7, "", "  ", "x".repeat(81)]) {
      assert.deepEqual(await call("skills:read", name), {
        ok: false,
        error: "That skill name isn't valid.",
      });
    }
    assert.equal((await call("skills:read", "Review")).error, "Sync the skill library first.");
    await call("skills:sync");
    assert.match((await call("skills:read", "../Review")).error, /^Unknown skill/);
    assert.equal(requests.length, 1);
  });

  it("reads a skill once per commit and forgets it after a sync", async () => {
    call("skills:save", REPO);
    assert.equal((await call("skills:sync")).status.cached, true);
    const first = await call("skills:read", " REVIEW ");
    assert.deepEqual(first, {
      ok: true,
      name: "Review",
      category: "code",
      description: "Reviews code",
      text: "Read it twice.",
      truncated: false,
      commitSha: SHA,
    });
    assert.deepEqual(await call("skills:read", "Review"), first);
    assert.equal(requests.length, 2);
    await call("skills:sync");
    await call("skills:read", "Review");
    assert.equal(requests.length, 4);
  });

  it("drops the synced index when the repo changes", async () => {
    call("skills:save", REPO);
    await call("skills:sync");
    const { status } = call("skills:save", { ...REPO, repo: "owner/other" });
    assert.deepEqual(status.skills, []);
    assert.equal(fs.existsSync(cacheFile), false);
  });

  it("logs only the code of a failed sync", async () => {
    call("skills:save", { ...REPO, token: TOKEN });
    skillLibrary.syncSkillLibrary = async () => ({
      ok: false,
      code: "auth",
      error: "No access.",
    });
    const refused = await call("skills:sync");
    assert.deepEqual([refused.ok, refused.code, refused.error], [false, "auth", "No access."]);
    skillLibrary.syncSkillLibrary = async () => {
      throw new Error(TOKEN);
    };
    const thrown = await call("skills:sync");
    assert.equal(thrown.code, "github");
    noToken(thrown);
    assert.deepEqual(logs, ["[skills:sync] auth", "[skills:sync] github"]);
  });

  it("asks for a new token when the saved one cannot be read", async () => {
    call("skills:save", { ...REPO, token: TOKEN });
    await call("skills:sync");
    encryption = false;
    const error = "Saved token couldn't be read — remove it and paste it again.";
    assert.equal((await call("skills:sync")).error, error);
    assert.deepEqual(await call("skills:read", "Review"), { ok: false, error });
    assert.equal(requests.length, 1);
  });

  it("serves the demo without a repo or a request", async () => {
    const { status } = call("skills:save", { enabled: true, demo: true });
    assert.equal(status.cached, true);
    const read = await call("skills:read", status.skills[0].name.toUpperCase());
    assert.deepEqual([read.ok, read.name, read.commitSha], [true, status.skills[0].name, "demo"]);
    assert.match((await call("skills:read", "nope")).error, /^Unknown demo skill/);
    assert.equal(requests.length, 0);
  });
});
