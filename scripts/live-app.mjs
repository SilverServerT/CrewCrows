#!/usr/bin/env node
/**
 * Local ops helper for the owner's running CrewCrows window (CDP 9321).
 * The app normally runs without a debug port: only `refresh` and `stop` work then.
 * Never prints room/password/invite values.
 *
 * Usage:
 *   node scripts/live-app.mjs status [--port 9321]
 *   node scripts/live-app.mjs refresh [--port 9321] [--no-build] [--debug]
 *   node scripts/live-app.mjs screenshot [--port 9321] [--selector .stage] [--out qa-out/live-stage.png]
 *   node scripts/live-app.mjs stop [--port 9321]
 *   node scripts/live-app.mjs clean-errors [--port 9321]
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectCdp, sleep, waitForDocument } from "./ui-qa/lib.mjs";
import { isOwnerApp, launchArgs, launchEnv } from "./live-launch.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAIN_FILE = path.join(ROOT, "electron", "main.cjs");
const USAGE = `Usage: node scripts/live-app.mjs <status|refresh|screenshot|stop|clean-errors> [options]

Options:
  --port <n>         Live CDP port (default 9321)
  --channel <name>   refresh: (reserved) no-op
  --pull             refresh: git pull --ff-only first (latest main)
  --no-build         refresh: skip npm run build
  --debug            refresh: open the debug port and test hook. Any local program can
                     then act as the owner, so only with the owner's word
  --selector <sel>   screenshot: CSS selector (default .stage)
  --out <file>       screenshot: output path (default qa-out/live-stage.png)
  --help, -h`;

function parseArgs(argv) {
  const out = { cmd: "", port: 9321, build: true, pull: false, debug: false, selector: ".stage", out: "qa-out/live-stage.png" };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--help" || a === "-h") { console.log(USAGE); process.exit(0); }
    else if (!out.cmd && !a.startsWith("-")) out.cmd = a;
    else if (a === "--port") out.port = Number(argv[++i]);
    else if (a === "--pull") out.pull = true;
    else if (a === "--no-build") out.build = false;
    else if (a === "--debug") out.debug = true;
    else if (a === "--selector") out.selector = argv[++i];
    else if (a === "--out") out.out = argv[++i];
    else throw new Error(`Unknown argument: ${a}\n${USAGE}`);
  }
  if (!Number.isInteger(out.port) || out.port <= 0) throw new Error("Invalid --port");
  return out;
}

async function mainPage(port) {
  let targets;
  try {
    targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  } catch {
    throw new Error(`No CrewCrows CDP endpoint on 127.0.0.1:${port}`);
  }
  const page = targets.find((t) => t.type === "page" && typeof t.url === "string" && t.url.startsWith("file:"));
  if (!page) throw new Error("CrewCrows app page not found on CDP port " + port);
  return page;
}

async function withCdp(port, fn) {
  const page = await mainPage(port);
  const cdp = await connectCdp(page.webSocketDebuggerUrl);
  try {
    await waitForDocument(cdp);
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    return await fn(cdp, page);
  } finally {
    try { cdp.ws?.close(); } catch {}
  }
}

async function evalJson(cdp, expression) {
  const raw = await cdp.eval(`JSON.stringify((() => { try { ${expression} } catch (e) { return { error: String(e && e.message || e) }; } })())`);
  return raw ? JSON.parse(raw) : null;
}

async function status(port) {
  return withCdp(port, async (cdp) => {
    const info = await evalJson(cdp, `
      const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
      const hist = JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}");
      let legacyErrors = 0;
      for (const list of Object.values(hist)) if (Array.isArray(list)) for (const e of list) if (e && e.self !== true && e.agent && typeof e.text === "string" && e.text.startsWith("Agent error: ")) legacyErrors++;
      let last = {}; try { last = JSON.parse(localStorage.getItem("crew.lastChannel.v1") || "{}"); } catch {}
      const crewRaw = JSON.parse(localStorage.getItem("crew.crews.v1") || "{}");
      const crews = Array.isArray(crewRaw) ? crewRaw : (crewRaw.crews || []);
      const active = crews.find((c) => c.id === localStorage.getItem("crew.activeCrew.v1")) || crews[0];
      const chId = active ? (last[active.id] || null) : null;
      const ch = active ? [...(active.channels || []), ...(active.customChannels || [])].find((c) => c.id === chId) : null;
      return {
        version: (document.body.innerText.match(/v\\d+\\.\\d+\\.\\d+/) || [])[0] || null,
        script: [...document.scripts].map((s) => s.src.split("/").pop()).filter(Boolean),
        testHook: Boolean(window.__crewTest),
        channel: ch ? { id: ch.id, name: ch.name, mode: ch.mode } : chId,
        layoutPreset: localStorage.getItem("crew.layoutPreset.v1") || "stack",
        geometry: { sidebar: r(".sidebar"), chat: r(".chat"), stageRow: r(".stage-row"), stage: r(".stage") },
        rosterHasFakeGuest: document.body.innerText.includes("Fake Guest"),
        legacyErrors,
        pageErrors: window.__pageErrors || 0,
      };
    `);
    console.log(JSON.stringify(info, null, 2));
    return info;
  });
}

/** Process ids that start the owner's app (Linux: read from /proc). */
function ownerAppPids() {
  const read = (pid, name) => fs.readFileSync(`/proc/${pid}/${name}`, "utf8").split("\0").filter(Boolean);
  return fs.readdirSync("/proc").filter((pid) => {
    if (!/^\d+$/.test(pid)) return false;
    try {
      const proc = { args: read(pid, "cmdline"), env: read(pid, "environ"), cwd: fs.readlinkSync(`/proc/${pid}/cwd`) };
      return isOwnerApp(proc, { mainFile: MAIN_FILE, home: os.homedir() });
    } catch {
      return false; // Gone already, or not ours to read.
    }
  }).map(Number);
}

async function stopOwnerApp() {
  for (const pid of ownerAppPids()) process.kill(pid, "SIGTERM");
  const deadline = Date.now() + 8000;
  while (ownerAppPids().length > 0) {
    if (Date.now() > deadline) throw new Error("The running app did not close");
    await sleep(200);
  }
}

async function refresh(port, { build, pull, debug }) {
  if (pull) {
    const p = spawnSync("git", ["pull", "--ff-only"], { cwd: ROOT, stdio: "inherit" });
    if (p.status !== 0) process.exit(p.status || 1);
  }
  if (build) {
    const r = spawnSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status || 1);
  }
  await stopOwnerApp();
  const electron = path.join(ROOT, "node_modules", ".bin", "electron");
  const logFile = "/tmp/opencode/crewcrows-live.log";
  fs.mkdirSync("/tmp/opencode", { recursive: true });
  const logFd = fs.openSync(logFile, "w");
  const args = launchArgs(MAIN_FILE, { debug, port });
  const env = launchEnv(process.env);
  if (!env.HOME) env.HOME = "/home/silverserver";
  if (!env.DISPLAY) env.DISPLAY = ":1";
  if (!env.WAYLAND_DISPLAY) env.WAYLAND_DISPLAY = "wayland-0";
  if (!env.XDG_RUNTIME_DIR) env.XDG_RUNTIME_DIR = `/run/user/${typeof process.getuid === "function" ? process.getuid() : 1000}`;
  const child = spawn(electron, args, { cwd: ROOT, env, detached: true, stdio: ["ignore", logFd, logFd] });
  child.unref();
  fs.closeSync(logFd);
  if (!debug) {
    await sleep(6000);
    const pids = ownerAppPids();
    if (pids.length === 0) throw new Error(`The app did not stay open, see ${logFile}`);
    console.log(`App restarted (pid ${pids.join(", ")}, no debug port, log ${logFile})`);
    return;
  }
  const deadline = Date.now() + 15000;
  let ok = false;
  while (Date.now() < deadline) {
    await sleep(400);
    try {
      const t = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      if (t.some((x) => x.type === "page" && String(x.url).startsWith("file:"))) { ok = true; break; }
    } catch {}
  }
  if (!ok) throw new Error(`Live app did not come up on CDP ${port}`);
  await sleep(1200);
  console.log(`Live app refreshed (pid ${child.pid}, CDP ${port}, log ${logFile})`);
  await status(port);
}

async function screenshot(port, selector, out) {
  return withCdp(port, async (cdp) => {
    const rect = await evalJson(cdp, `const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height };`);
    if (!rect || !rect.width || !rect.height) throw new Error(`Selector not found or empty: ${selector}`);
    const r = await cdp.send("Page.captureScreenshot", { format: "png", clip: { ...rect, scale: 1 } });
    const outFile = path.resolve(ROOT, out);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, Buffer.from(r.data, "base64"));
    console.log(JSON.stringify({ ok: true, selector, out: path.relative(ROOT, outFile), bytes: fs.statSync(outFile).size }));
  });
}

async function cleanErrors(port) {
  return withCdp(port, async (cdp) => {
    const n = await evalJson(cdp, `
      const h = JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}");
      let removed = 0;
      for (const [ch, arr] of Object.entries(h)) {
        if (!Array.isArray(arr)) continue;
        const next = arr.filter((e) => !(e && e.self !== true && e.agent && typeof e.text === "string" && e.text.startsWith("Agent error: ")));
        removed += arr.length - next.length; h[ch] = next;
      }
      if (removed > 0) localStorage.setItem("crew.chatHistory.v1", JSON.stringify(h));
      return { removed };
    `);
    console.log(JSON.stringify(n));
  });
}

try {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.cmd === "status") await status(opts.port);
  else if (opts.cmd === "refresh") await refresh(opts.port, opts);
  else if (opts.cmd === "screenshot") await screenshot(opts.port, opts.selector, opts.out);
  else if (opts.cmd === "stop") { await stopOwnerApp(); console.log("App stopped"); }
  else if (opts.cmd === "clean-errors") await cleanErrors(opts.port);
  else { console.error(USAGE); process.exit(1); }
} catch (err) {
  console.error(String(err?.message || err));
  process.exit(1);
}
