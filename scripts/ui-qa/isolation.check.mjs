/**
 * Fast checks that QA and helper scripts stay away from the owner's desktop
 * and clean up after themselves. Starts no app.
 *
 * Usage: node --test scripts/ui-qa/isolation.check.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ROOT, isolatedEnv, requireCdpPort, sleep } from "./lib.mjs";

const LIFECYCLE = new URL("./lifecycle.mjs", import.meta.url).href;
const linuxOnly = { skip: process.platform !== "linux", concurrency: true };

test("the owner's port needs --live and there is no default", () => {
  assert.throws(() => requireCdpPort(undefined), /--port is required/);
  assert.throws(() => requireCdpPort("abc"), /Invalid/);
  for (const port of [9321, "9321", " 9321", "9321.0", "0x2469", 9226]) {
    assert.throws(() => requireCdpPort(port), /live app/);
  }
  assert.equal(requireCdpPort("9321", { live: true }), 9321);
  assert.equal(requireCdpPort("9444"), 9444);
});

test("state-changing helpers refuse to run without a safe port", () => {
  // 9226 is refused like 9321, but nothing listens there if the guard breaks.
  const run = (...args) =>
    spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8" });
  const inject = "scripts/chat-inject.mjs";
  const guest = "scripts/fake-guest.mjs";
  for (const [args, message] of [
    [[inject, "hi"], /--port is required/],
    [[inject, "--port", "9226", "hi"], /live app/],
    [[guest, "start"], /--port is required/],
    [[guest, "start", "--port", "9226"], /live app/],
    [[guest, "status", "--port", "9226"], /live app/],
  ]) {
    const r = run(...args);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stderr, message);
  }
});

test("only the owner's app helper defaults to the owner's port", () => {
  const dir = path.join(ROOT, "scripts");
  const files = fs
    .readdirSync(dir, { recursive: true })
    .filter((f) => /\.(mjs|cjs)$/.test(f) && f !== "live-app.mjs");
  for (const file of files) {
    const text = fs.readFileSync(path.join(dir, file), "utf8");
    assert.doesNotMatch(text, /port\s*[:=]\s*9321/i, file);
  }
});

test("the test environment has no path to the owner's desktop", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "crew-env-check-"));
  try {
    const env = isolatedEnv({ display: ":999", home, extra: { X_TEST: "1" } });
    for (const name of [
      "WAYLAND_DISPLAY",
      "WAYLAND_SOCKET",
      "XAUTHORITY",
      "SESSION_MANAGER",
      "AT_SPI_BUS_ADDRESS",
    ]) {
      assert.equal(name in env, false, name);
    }
    assert.equal(env.DISPLAY, ":999");
    assert.equal(env.X_TEST, "1");
    assert.equal(env.XDG_RUNTIME_DIR, path.join(home, "runtime"));
    assert.equal(fs.statSync(env.XDG_RUNTIME_DIR).mode & 0o777, 0o700);
    const bus = env.DBUS_SESSION_BUS_ADDRESS.replace("unix:path=", "");
    assert.ok(bus.startsWith(home));
    assert.equal(fs.existsSync(bus), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/* Children: a shell plus its own helper, so whole groups are covered. */

const running = (pid) => {
  try {
    // A zombie waiting for its parent counts as stopped.
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return !/\) [ZX] /.test(stat);
  } catch {
    return false;
  }
};

async function startParent(ending, { trap = "", options = "{}" } = {}) {
  const code = `
    import { spawnOwned, stopAllOwned } from ${JSON.stringify(LIFECYCLE)};
    const c = spawnOwned("sh", ["-c", ${JSON.stringify(`${trap} sleep 60 & echo $$ $!; wait; wait`)}],
      { stdio: ["ignore", "pipe", "inherit"], ...${options} });
    c.stdout.once("data", (d) => { process.stdout.write(d); setTimeout(async () => { ${ending} }, 100); });
    setInterval(() => {}, 1000);`;
  const parent = spawn(process.execPath, ["--input-type=module", "-e", code], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  const closed = new Promise((r) => parent.once("exit", (c, s) => r(c ?? s)));
  const line = await new Promise((r) => parent.stdout.once("data", r));
  const pids = String(line).trim().split(/\s+/).map(Number);
  assert.equal(pids.length, 2);
  return { parent, closed, pids };
}

async function assertStopped(pids) {
  for (let i = 0; i < 50 && pids.some(running); i++) await sleep(100);
  const left = pids.filter(running);
  for (const pid of left) process.kill(pid, "SIGKILL");
  assert.deepEqual(left, []);
}

test("children stop with their launcher", linuxOnly, async (t) => {
  const cases = [
    ["normal end", "await stopAllOwned(); process.exit(0)", null, 0],
    ["process.exit", "process.exit(3)", null, 3],
    ["uncaught error", "throw new Error('x')", null, 1],
    ["SIGINT", "", "SIGINT", 130],
    ["SIGTERM", "", "SIGTERM", 143],
    ["SIGTERM, stubborn child", "", "SIGTERM", 143, { trap: "trap '' TERM;" }],
  ];
  await Promise.all(
    cases.map(([name, ending, signal, expected, options]) =>
      t.test(name, async () => {
        const { parent, closed, pids } = await startParent(ending, options);
        if (signal) parent.kill(signal);
        assert.equal(await closed, expected);
        await assertStopped(pids);
      }),
    ),
  );
});

test("a killed launcher still takes its direct child down", linuxOnly, async () => {
  const { parent, closed, pids } = await startParent("");
  parent.kill("SIGKILL");
  await closed;
  const [child, helper] = pids;
  try {
    await assertStopped([child]);
  } finally {
    // The kernel signals the direct child only; Electron stops its own helpers.
    if (running(helper)) process.kill(helper, "SIGKILL");
  }
});

test("the maximum lifetime stops a child", linuxOnly, async () => {
  const { parent, closed, pids } = await startParent("", {
    options: "{ maxLifetimeMs: 500 }",
  });
  await assertStopped(pids);
  parent.kill("SIGTERM");
  await closed;
});
