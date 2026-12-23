#!/usr/bin/env node
/**
 * Manage a hidden VDO.Ninja fake guest in the owner's active crew/channel.
 * Reads room/password from the live renderer in memory only; never logs them.
 *
 * Usage:
 *   node scripts/fake-guest.mjs start [--source steve|testmedia|fakecam]
 *                                     [--channel general] [--label "Fake Guest"]
 *                                     [--port 9321]
 *   node scripts/fake-guest.mjs status [--port 9321]
 *   node scripts/fake-guest.mjs stop
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectCdp, sleep, waitForDocument } from "./ui-qa/lib.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PID_FILE = "/tmp/opencode/fake-guest.pid";
const META_FILE = "/tmp/opencode/fake-guest.json";
const USAGE = `Usage: node scripts/fake-guest.mjs <start|status|stop> [options]

Options:
  --source <steve|testmedia|fakecam>  video source (default steve = VDO.Ninja sample clip)
  --channel <name|id>                 channel/group (default general)
  --label <name>                      guest display name (default "Fake Guest")
  --port <n>                          live app CDP port (default 9321)
  --help, -h`;

function parseArgs(argv) {
  const out = { cmd: "", source: "steve", channel: "general", label: "Fake Guest", port: 9321 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--help" || a === "-h") { console.log(USAGE); process.exit(0); }
    else if (!out.cmd && !a.startsWith("-")) out.cmd = a;
    else if (a === "--source") out.source = argv[++i];
    else if (a === "--channel") out.channel = argv[++i];
    else if (a === "--label") out.label = argv[++i];
    else if (a === "--port") out.port = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${a}\n${USAGE}`);
  }
  if (!["steve", "testmedia", "fakecam"].includes(out.source)) throw new Error("--source must be steve, testmedia, or fakecam");
  if (!Number.isInteger(out.port) || out.port <= 0) throw new Error("Invalid --port");
  return out;
}

function readPid() {
  try { return Number(fs.readFileSync(PID_FILE, "utf8").trim()) || 0; } catch { return 0; }
}
function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}
function readMeta() {
  try { return JSON.parse(fs.readFileSync(META_FILE, "utf8")); } catch { return null; }
}
function stopGuest() {
  const pid = readPid();
  const wasRunning = alive(pid);
  if (wasRunning) { try { process.kill(pid, "SIGTERM"); } catch {} }
  try { fs.rmSync(PID_FILE, { force: true }); } catch {}
  try { fs.rmSync(META_FILE, { force: true }); } catch {}
  return { stopped: pid, wasRunning };
}

async function readLiveCrew(port) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = targets.find((t) => t.type === "page" && typeof t.url === "string" && t.url.startsWith("file:"));
  if (!page) throw new Error(`CrewCrows app page not found on CDP ${port}`);
  const cdp = await connectCdp(page.webSocketDebuggerUrl);
  try {
    await waitForDocument(cdp);
    const raw = await cdp.eval(`JSON.stringify((() => {
      const raw = JSON.parse(localStorage.getItem("crew.crews.v1") || "{}");
      const crews = Array.isArray(raw) ? raw : (raw.crews || []);
      const activeId = localStorage.getItem("crew.activeCrew.v1");
      const crew = crews.find((c) => c.id === activeId) || crews[0];
      if (!crew) return null;
      let last = {}; try { last = JSON.parse(localStorage.getItem("crew.lastChannel.v1") || "{}"); } catch {}
      return { room: crew.room, password: crew.password, crewId: crew.id, lastChannel: last[crew.id] || null, channels: [...(crew.channels || []), ...(crew.customChannels || [])].map((c) => ({ id: c.id, name: c.name, mode: c.mode })) };
    })())`);
    return raw ? JSON.parse(raw) : null;
  } finally {
    try { cdp.ws?.close(); } catch {}
  }
}

async function rosterHasLabel(port, label) {
  try {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const page = targets.find((t) => t.type === "page" && typeof t.url === "string" && t.url.startsWith("file:"));
    if (!page) return false;
    const cdp = await connectCdp(page.webSocketDebuggerUrl);
    try {
      await waitForDocument(cdp);
      const raw = await cdp.eval(`[...document.querySelectorAll(".member")].some((m) => (m.innerText || "").includes(${JSON.stringify(label)}))`);
      return raw === true || raw === "true";
    } finally { try { cdp.ws?.close(); } catch {} }
  } catch { return false; }
}

async function start(opts) {
  if (opts.source === "steve") {
    // Preload fetches the sample clip from vdo.ninja; no special API probe needed.
  }
  const crew = await readLiveCrew(opts.port);
  if (!crew?.room || !crew?.password) throw new Error("Could not read active crew credentials from live app");
  const want = String(opts.channel || "general").trim().toLowerCase();
  const ch = crew.channels.find((c) => c.id.toLowerCase() === want || c.name.toLowerCase() === want)
    || crew.channels.find((c) => c.id.toLowerCase() === (crew.lastChannel || "").toLowerCase());
  if (!ch) throw new Error(`Channel not found: ${opts.channel}`);
  const url = new URL("https://vdo.ninja/");
  const params = {
    room: crew.room,
    password: crew.password,
    label: opts.label,
    group: ch.id,
    groupmode: "",
    cleanoutput: "",
    autostart: "",
    hidechat: "",
    showlabels: "",
    webcam: "",
    push: "",
    audiodevice: "0",
  };
  if (opts.source === "testmedia") Object.assign(params, {
    testmedia: "video", testfps: "30", testwidth: "1280", testheight: "720",
  });
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const oldPid = readPid();
  if (alive(oldPid)) { try { process.kill(oldPid, "SIGTERM"); } catch {} await sleep(800); }
  const home = opts.source === "steve" ? "/tmp/opencode/fake-guest-steve-home" : opts.source === "testmedia" ? "/tmp/opencode/fake-guest-testmedia-home" : "/tmp/opencode/fake-guest-home";
  fs.mkdirSync(home, { recursive: true });
  const electron = path.join(ROOT, "node_modules", ".bin", "electron");
  const args = [path.join(ROOT, "scripts", "fake-guest-main.cjs"), "--mute-audio"];
  if (opts.source === "fakecam") args.push("--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream");
  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    DISPLAY: process.env.DISPLAY || ":1",
    WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY || "wayland-0",
    XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || `/run/user/${typeof process.getuid === "function" ? process.getuid() : 1000}`,
    FAKE_GUEST_URL: url.href,
    ...(opts.source === "steve" ? { FAKE_GUEST_PRELOAD: path.join(ROOT, "scripts", "fake-guest-preload.cjs") } : {}),
  };
  const child = spawn(electron, args, { cwd: ROOT, env, detached: true, stdio: "ignore" });
  child.unref();
  const meta = { pid: child.pid, label: opts.label, channelId: ch.id, channelName: ch.name, source: opts.source };
  fs.writeFileSync(PID_FILE, String(child.pid));
  fs.writeFileSync(META_FILE, JSON.stringify(meta));
  let inRoster = false;
  for (let i = 0; i < 14 && !inRoster; i += 1) {
    await sleep(1000);
    inRoster = await rosterHasLabel(opts.port, opts.label);
  }
  console.log(JSON.stringify({ launched: true, ...meta, inRoster }));
}

async function status(port) {
  const pid = readPid();
  const meta = readMeta();
  const running = alive(pid);
  const inRoster = running && meta?.label ? await rosterHasLabel(port, meta.label) : false;
  console.log(JSON.stringify({ running, pid, ...(meta || {}), inRoster }, null, 2));
}

try {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.cmd === "start") await start(opts);
  else if (opts.cmd === "status") await status(opts.port);
  else if (opts.cmd === "stop") console.log(JSON.stringify({ stopped: stopGuest() }));
  else { console.error(USAGE); process.exit(1); }
} catch (err) {
  console.error(String(err?.message || err));
  process.exit(1);
}
