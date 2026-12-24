"use strict";

// claudeCode.cjs against a fake `claude` program. No real Claude calls.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createClaudeCode, DENY_FILES } = require("./claudeCode.cjs");

const posix = process.platform !== "win32";
const options = { skip: posix ? false : "the fake claude is a script" };

// Behaviour comes from mode.json: the environment is filtered.
const FAKE = `
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const dir = __dirname;
const mode = JSON.parse(fs.readFileSync(path.join(dir, "mode.json"), "utf8"));
const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log((mode.version || "2.1.263") + " (Claude Code)");
  process.exit(0);
}
if (args[0] === "auth") {
  console.log(JSON.stringify({ loggedIn: !mode.loggedOut, email: "x@y.z" }));
  process.exit(mode.loggedOut ? 1 : 0);
}
let prompt = "";
process.stdin.on("data", (d) => (prompt += d));
process.stdin.on("end", () => {
  fs.writeFileSync(path.join(dir, "record.json"), JSON.stringify({
    args, prompt, cwd: process.cwd(), env: process.env,
  }));
  const reply = (body, code) => {
    process.stdout.write(JSON.stringify(body), () => process.exit(code));
  };
  if (mode.kind === "hang") {
    if (mode.ignoreTerm) process.on("SIGTERM", () => {});
    const child = spawn(process.execPath, ["-e",
      "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"], { stdio: "inherit" });
    fs.writeFileSync(path.join(dir, "pids.json"), JSON.stringify([process.pid, child.pid]));
    setInterval(() => {}, 1000);
  } else if (mode.kind === "huge") {
    process.stdout.write("x".repeat(3 * 1024 * 1024));
    setInterval(() => {}, 1000);
  } else if (mode.kind === "logged-out") {
    reply({ is_error: true, result: "Not logged in · Please run /login" }, 1);
  } else if (mode.kind === "fail") {
    process.stderr.write("boom at " + dir + " for x@y.z");
    reply({ is_error: true, result: "failed reading " + dir }, 1);
  } else {
    reply({ is_error: false, result: "answer: " + prompt, modelUsage: {} }, 0);
  }
});
`;

function rig(mode = {}, extra = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-")));
  const home = path.join(root, "home");
  const userData = path.join(home, ".config", "crewcrows");
  const bin = path.join(root, "bin");
  const project = path.join(home, "project");
  for (const dir of [userData, bin, project]) fs.mkdirSync(dir, { recursive: true });
  const program = path.join(bin, "claude");
  fs.writeFileSync(program, `#!${process.execPath}\n${FAKE}`, { mode: 0o755 });
  const setMode = (next) =>
    fs.writeFileSync(path.join(bin, "mode.json"), JSON.stringify(next));
  setMode(mode);
  let pick = project;
  const cc = createClaudeCode({
    userDataDir: userData,
    homeDir: home,
    systemDirs: [],
    env: {
      HOME: home,
      PATH: `${bin}:relative:${project}`,
      USER: "u",
      LANG: "C",
      ANTHROPIC_API_KEY: "nope",
      CLAUDE_CODE_X: "nope",
      CREW_TEST_HOOK: "1",
    },
    pickDirectory: () => pick,
    timeoutMs: 8000,
    killGraceMs: 200,
    ...extra,
  });
  const record = () => JSON.parse(fs.readFileSync(path.join(bin, "record.json"), "utf8"));
  const pids = () => JSON.parse(fs.readFileSync(path.join(bin, "pids.json"), "utf8"));
  const choose = (dir) => {
    pick = dir;
    return cc.pickFolder("conn-1");
  };
  const ask = (over = {}) =>
    cc.run({ connectionId: "conn-1", jobId: "job-1", prompt: "hello", ...over });
  return { cc, root, home, userData, bin, project, program, setMode, record, pids, choose, ask };
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    // A zombie waiting for its parent is dead.
    return !/\) Z /.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch (err) {
    return err.code !== "ESRCH" && err.code !== "ENOENT";
  }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check) {
  for (let i = 0; i < 200 && !check(); i += 1) await wait(20);
  assert.ok(check(), "condition not reached");
}

test("keeps the folder in main and hands out its name only", options, async () => {
  const r = rig();
  assert.deepEqual(await r.choose(r.project), { ok: true, name: "project" });
  assert.deepEqual(r.cc.folder("conn-1"), { ok: true, name: "project" });
  r.cc.forget("conn-1");
  assert.deepEqual(r.cc.folder("conn-1"), { ok: true, name: null });
});

test("writes the home folder as ~ in an answer", options, async () => {
  const r = rig();
  await r.choose(r.project);
  const said = async (prompt) => (await r.ask({ prompt })).text;
  assert.equal(await said(`in \`${r.project}\`, ${r.home}/a.`), "answer: in `~/project`, ~/a.");
  assert.equal(await said(`home is ${r.home}. ok`), "answer: home is ~. ok");
  // Another folder that only starts or ends the same stays as it is.
  const other = `${r.home}2/x ${r.home}-old /mnt${r.home}/y`;
  assert.equal(await said(other), `answer: ${other}`);
});

test("refuses folders that are too broad or private, also through links", options, async () => {
  const r = rig();
  const link = path.join(r.root, "link-home");
  fs.symlinkSync(r.home, link);
  const claudeDir = path.join(r.home, ".claude");
  fs.mkdirSync(claudeDir);
  for (const bad of ["/", r.home, r.root, link, r.userData, path.join(r.home, ".config"), claudeDir]) {
    const res = await r.choose(bad);
    assert.equal(res.code, "folder-refused", bad);
    assert.ok(!res.error.includes(bad) || bad === "/");
  }
  assert.equal(r.cc.folder("conn-1").name, null);
});

test("refuses folders holding other logins and keys", options, async () => {
  const elsewhere = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-data-")));
  const r = rig({}, { userDataDir: elsewhere });
  const at = (...parts) => {
    const dir = path.join(r.home, ...parts);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  for (const bad of [at(".config"), at(".config", "gh"), at(".aws"), at(".aws", "sso"), at(".gnupg")]) {
    assert.equal((await r.choose(bad)).code, "folder-refused", bad);
  }
  assert.equal((await r.choose(at(".config", "myproject"))).ok, true);
});

test("drops a PATH entry that only leads into the project", options, async () => {
  const r = rig();
  const tools = path.join(r.project, "tools");
  fs.mkdirSync(tools);
  const link = path.join(r.root, "innocent");
  fs.symlinkSync(tools, link);
  const cc = createClaudeCode({
    userDataDir: r.userData, homeDir: r.home, systemDirs: [],
    env: { HOME: r.home, PATH: `${link}:${r.bin}` },
    pickDirectory: () => r.project,
  });
  await cc.pickFolder("conn-1");
  assert.equal((await cc.run({ connectionId: "conn-1", jobId: "j", prompt: "p" })).ok, true);
  assert.equal(r.record().env.PATH, r.bin);
});

test("denies the wider list of secret files", options, async () => {
  const r = rig();
  await r.choose(r.project);
  await r.ask();
  const args = r.record().args;
  const { deny } = JSON.parse(args[args.indexOf("--settings") + 1]).permissions;
  for (const file of [
    ".git-credentials", ".aws/**", ".git/modules/**/config", ".pypirc", "id_ecdsa*",
    "id_dsa*", "*.pfx", "*.jks", "*.tfvars", "*.tfstate*", ".claude/settings.local.json",
  ]) {
    assert.ok(deny.includes(`Read(./${file})`), file);
    assert.ok(deny.includes(`Read(./**/${file})`), file);
  }
});

test("checks the folder again at each run", options, async () => {
  const r = rig();
  await r.choose(r.project);
  fs.rmdirSync(r.project);
  fs.symlinkSync(r.home, r.project);
  assert.equal((await r.ask()).code, "folder-gone");
  assert.equal(fs.existsSync(path.join(r.bin, "record.json")), false);
});

test("runs with fixed arguments, a clean environment and the prompt on stdin", options, async () => {
  const r = rig();
  await r.choose(r.project);
  const res = await r.ask({ prompt: "--help; rm -rf /", model: "sonnet" });
  assert.deepEqual(res, { ok: true, text: "answer: --help; rm -rf /" });
  const seen = r.record();
  assert.equal(seen.cwd, r.project);
  assert.equal(seen.prompt, "--help; rm -rf /");
  assert.ok(!seen.args.some((a) => a.includes("rm -rf")));
  for (const flag of ["-p", "--restricted", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"]) {
    assert.ok(seen.args.includes(flag), flag);
  }
  const after = (flag) => seen.args[seen.args.indexOf(flag) + 1];
  assert.equal(after("--tools"), "Read,Grep,Glob");
  assert.equal(after("--permission-prompts"), "none");
  assert.equal(after("--output-format"), "json");
  assert.equal(after("--model"), "sonnet");
  assert.match(after("--append-system-prompt"), /Crew chat/);
  assert.match(after("--append-system-prompt"), /cannot make or post pictures/);
  assert.match(after("--append-system-prompt"), /"Generate an AI image"/);
  assert.ok(after("--append-system-prompt").length < 900);
  const settings = JSON.parse(after("--settings"));
  assert.equal(settings.disableAllHooks, true);
  for (const file of [".env*", "*.pem", "*.key", "id_rsa*", "id_ed25519*", ".npmrc", ".netrc", "credentials*.json", ".git/config", "*.p12", "*.keystore"]) {
    assert.ok(DENY_FILES.includes(file), file);
    assert.ok(settings.permissions.deny.includes(`Read(./${file})`), file);
    assert.ok(settings.permissions.deny.includes(`Read(./**/${file})`), file);
  }
  assert.deepEqual(
    Object.keys(seen.env).filter((k) => k !== "__CF_USER_TEXT_ENCODING").sort(),
    ["HOME", "LANG", "PATH", "USER"],
  );
  assert.equal(seen.env.PATH, r.bin);
});

test("rejects bad ids, prompts and model names before anything runs", options, async () => {
  const r = rig();
  await r.choose(r.project);
  for (const bad of [
    { connectionId: "../x" },
    { jobId: "" },
    { prompt: "" },
    { prompt: "x".repeat(20000) },
    { model: "--dangerously-skip-permissions" },
    { model: "a b" },
    { model: 5 },
  ]) {
    assert.equal((await r.ask(bad)).code, "bad-request", JSON.stringify(bad).slice(0, 80));
  }
  assert.equal(fs.existsSync(path.join(r.bin, "record.json")), false);
});

test("never runs a program from inside the project folder", options, async () => {
  const r = rig();
  await r.choose(r.project);
  fs.copyFileSync(r.program, path.join(r.project, "claude"));
  fs.unlinkSync(r.program);
  assert.equal((await r.ask()).code, "not-found");
  fs.symlinkSync(path.join(r.project, "claude"), r.program);
  assert.equal((await r.ask()).code, "not-found");
});

test("refuses an old version and never runs it", options, async () => {
  const r = rig({ version: "2.1.247" });
  await r.choose(r.project);
  const res = await r.ask();
  assert.equal(res.code, "old-version");
  assert.match(res.error, /2\.1\.248/);
  assert.equal(fs.existsSync(path.join(r.bin, "record.json")), false);
});

test("test() checks program, version, login and folder without a question", options, async () => {
  const r = rig();
  assert.equal((await r.cc.test("conn-1")).code, "no-folder");
  await r.choose(r.project);
  assert.deepEqual(await r.cc.test("conn-1"), { ok: true, version: "2.1.263", folder: "project" });
  r.setMode({ loggedOut: true });
  assert.equal(
    (await r.cc.test("conn-1")).error,
    "Claude Code isn't logged in on this computer. Run `claude auth login` in a terminal first.",
  );
  assert.equal(fs.existsSync(path.join(r.bin, "record.json")), false);
});

test("says when it is not logged in, and keeps other errors free of details", options, async () => {
  const r = rig({ kind: "logged-out" });
  await r.choose(r.project);
  assert.equal((await r.ask()).code, "not-logged-in");
  r.setMode({ kind: "fail" });
  const res = await r.ask({ jobId: "job-2" });
  assert.equal(res.code, "failed");
  assert.ok(!res.error.includes(r.root) && !res.error.includes("x@y.z"));
});

test("stops an oversize answer", options, async () => {
  const r = rig({ kind: "huge" });
  await r.choose(r.project);
  assert.equal((await r.ask()).code, "too-large");
});

test("cancel ends the program and its children, also when SIGTERM is ignored", options, async () => {
  const r = rig({ kind: "hang", ignoreTerm: true });
  await r.choose(r.project);
  const running = r.ask();
  await until(() => fs.existsSync(path.join(r.bin, "pids.json")));
  assert.equal((await r.ask({ jobId: "job-2" })).code, "busy");
  r.cc.cancel("job-1");
  assert.equal((await running).code, "cancelled");
  const pids = r.pids();
  await until(() => pids.every((pid) => !alive(pid)));
});

test("a job cancelled before it started never runs", options, async () => {
  const r = rig();
  await r.choose(r.project);
  r.cc.cancel("job-1");
  assert.equal((await r.ask()).code, "cancelled");
  const second = r.ask({ jobId: "job-2" });
  r.cc.cancel("job-2"); // during the checks, before the program starts
  assert.equal((await second).code, "cancelled");
  assert.equal(fs.existsSync(path.join(r.bin, "record.json")), false);
});

test("ends a run at the time limit", options, async () => {
  const r = rig({ kind: "hang" }, { timeoutMs: 1500 });
  await r.choose(r.project);
  assert.equal((await r.ask()).code, "timeout");
  const pids = r.pids();
  await until(() => pids.every((pid) => !alive(pid)));
});

test("quitting kills at once", options, async () => {
  const r = rig({ kind: "hang", ignoreTerm: true });
  await r.choose(r.project);
  const running = r.ask();
  await until(() => fs.existsSync(path.join(r.bin, "pids.json")));
  r.cc.killAllNow();
  assert.equal((await running).code, "cancelled");
  const pids = r.pids();
  await until(() => pids.every((pid) => !alive(pid)));
});
