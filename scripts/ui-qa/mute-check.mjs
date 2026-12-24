#!/usr/bin/env node
/**
 * Two-client check that a muted microphone sends no sound.
 *
 * Peer B talks (fake microphone), Peer A listens. Every VDO.Ninja frame of
 * both apps gets a small probe before its own scripts run. The probe reads the
 * WebRTC audio counters about every 50 ms and streams them here:
 *   heard = inbound-rtp totalAudioEnergy on Peer A (sound actually played out)
 *   sent  = media-source totalAudioEnergy on Peer B (sound given to WebRTC)
 * Both counters are cumulative, so sound between two samples is not missed.
 *
 * Isolated: private Xvfb, no session bus, throwaway HOMEs, fake media, muted speakers, free
 * ports. Needs a current `dist` and internet access to VDO.Ninja.
 *
 * Usage: node scripts/ui-qa/mute-check.mjs [--only first,muted,unmuted,hold,popout,nomute]
 *          [--out qa-out/mute-check] [--beep] [--keep-temp]
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  MAIN_PAGE,
  ROOT,
  VIEWPORT,
  applySeedAndReload,
  clickByText,
  clickElement,
  connectCdp,
  fillInput,
  findFreeDisplay,
  freePort,
  seedState,
  sleep,
  startXvfb,
  tempRoot,
  waitFor,
  waitForDocument,
} from "./lib.mjs";

const GROUPS = ["first", "muted", "unmuted", "hold", "popout", "nomute"];
const FORBIDDEN_PORTS = new Set([9321, 9226, 5173]);
/** An interval counts as sound above this RMS (0.001 = -60 dBFS). */
const SOUND_RMS = 0.001;
/**
 * VDO.Ninja fades out over about half a second on mute, plus the jitter
 * buffer. The real tail is reported as lastSoundAfter...Ms.
 */
const MUTE_TAIL_MS = 1000;
const SILENCE_AFTER_MS = 5000;
const REJOIN_TIMEOUT_MS = 40000;
const MAX_SAMPLE_GAP_MS = 100;
const MIC_ON = "Turn microphone on";
const MIC_MUTE = "Mute microphone";
const MIC_UNMUTE = "Unmute microphone";

function parseArgs(argv) {
  const out = {
    only: GROUPS,
    outDir: path.join(ROOT, "qa-out", "mute-check"),
    beep: false,
    keepTemp: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--beep") out.beep = true;
    else if (arg === "--keep-temp") out.keepTemp = true;
    else if (arg === "--out" && argv[i + 1]) {
      out.outDir = path.resolve(ROOT, argv[++i]);
    } else if (arg === "--only" && argv[i + 1]) {
      out.only = argv[++i].split(",");
      const bad = out.only.filter((g) => !GROUPS.includes(g));
      if (bad.length) throw new Error(`Unknown group: ${bad.join(", ")}`);
    } else throw new Error(`Unknown or incomplete argument: ${arg}`);
  }
  return out;
}

const OPTS = parseArgs(process.argv.slice(2));
const log = (...args) => console.log(...args);

/* ------------------------------------------------------------------ */
/* Probe injected into every VDO.Ninja frame                           */
/* ------------------------------------------------------------------ */

function probeMain() {
  if (location.hostname !== "vdo.ninja" || window.__qaProbe) return;
  window.__qaProbe = true;
  const frame = Math.random().toString(36).slice(2, 10);
  const emit = (msg) => {
    try {
      window.__qaEmit(JSON.stringify({ frame, ...msg }));
    } catch {
      // Binding not there yet: the next tick tries again.
    }
  };
  const q = new URLSearchParams(location.search);
  // Flags only: the full address holds the room password.
  emit({
    type: "frame",
    t: Date.now(),
    stage: q.has("group") && !q.has("director"),
    mute: q.has("mute"),
    micOff: q.get("audiodevice") === "0",
    camOff: q.get("videodevice") === "0",
    urlLength: location.href.length,
  });
  const pcs = [];
  const Native = window.RTCPeerConnection;
  const Wrapped = new Proxy(Native, {
    construct(target, args, newTarget) {
      const pc = Reflect.construct(target, args, newTarget);
      pcs.push({ id: pcs.length, pc, busy: false });
      return pc;
    },
  });
  window.RTCPeerConnection = Wrapped;
  if (window.webkitRTCPeerConnection) window.webkitRTCPeerConnection = Wrapped;
  const sample = async (entry) => {
    if (entry.busy || entry.pc.connectionState === "closed") return;
    entry.busy = true;
    try {
      const rows = [];
      for (const [dir, list, type] of [
        ["r", entry.pc.getReceivers(), "inbound-rtp"],
        ["s", entry.pc.getSenders(), "media-source"],
      ]) {
        for (const end of list) {
          if (end.track?.kind !== "audio") continue;
          const stats = await end.getStats();
          const t = Date.now();
          for (const s of stats.values()) {
            if (s.type !== type || s.kind !== "audio") continue;
            rows.push([t, dir, s.id, s.totalAudioEnergy || 0,
              s.totalSamplesDuration || 0, s.packetsReceived || 0]);
          }
        }
      }
      if (rows.length) emit({ type: "audio", pc: entry.id, rows });
    } catch {
      // Connection went away mid-read.
    } finally {
      entry.busy = false;
    }
  };
  setInterval(() => pcs.forEach((entry) => void sample(entry)), 50);
}

const PROBE = `(${probeMain.toString()})()`;

/**
 * Follows every page and frame of one app through the browser endpoint and
 * installs the probe while each new frame is still paused.
 */
class MediaWatch {
  constructor(side) {
    this.side = side;
    this.nextId = 1;
    this.pending = new Map();
    this.sessions = new Map();
    this.frames = [];
    this.tracks = new Map();
    this.holdFrames = false;
    this.heldCount = 0;
  }

  async start(port) {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`);
    const { webSocketDebuggerUrl } = await res.json();
    this.ws = new WebSocket(webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", () => reject(new Error("media CDP failed")), { once: true });
    });
    this.ws.addEventListener("message", (e) => this.onMessage(JSON.parse(String(e.data))));
    await this.autoAttach();
  }

  autoAttach(sessionId) {
    return this.send("Target.setAutoAttach",
      { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId);
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 10000);
      this.pending.set(id, { resolve, reject, timer, method });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  onMessage(msg) {
    if (msg.id !== undefined) {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) entry.reject(new Error(`${entry.method}: ${msg.error.message}`));
      else entry.resolve(msg.result || {});
    } else if (msg.method === "Target.attachedToTarget") {
      this.onAttached(msg.params);
    } else if (msg.method === "Target.detachedFromTarget") {
      this.sessions.delete(msg.params.sessionId);
    } else if (msg.method === "Runtime.bindingCalled" && msg.params.name === "__qaEmit") {
      this.onProbe(JSON.parse(msg.params.payload), msg.sessionId);
    }
  }

  onAttached({ sessionId, targetInfo }) {
    this.sessions.set(sessionId, targetInfo);
    const quiet = (p) => p.catch(() => {});
    if (targetInfo.type === "page" || targetInfo.type === "iframe") {
      // Order matters: all of this must be queued before the frame resumes.
      quiet(this.send("Page.enable", {}, sessionId));
      quiet(this.send("Runtime.enable", {}, sessionId));
      quiet(this.send("Runtime.addBinding", { name: "__qaEmit" }, sessionId));
      quiet(this.send("Page.addScriptToEvaluateOnNewDocument", { source: PROBE }, sessionId));
      quiet(this.autoAttach(sessionId));
      if (this.holdFrames && targetInfo.type === "iframe") {
        this.heldCount += 1;
        return;
      }
    }
    quiet(this.send("Runtime.runIfWaitingForDebugger", {}, sessionId));
  }

  onProbe(msg, sessionId) {
    if (msg.type === "frame") {
      this.frames.push({ ...msg, sessionId });
      return;
    }
    const frame = this.frames.find((f) => f.frame === msg.frame);
    for (const [t, dir, id, energy, duration, packets] of msg.rows) {
      const key = `${msg.frame}:${msg.pc}:${dir}:${id}`;
      if (!this.tracks.has(key)) {
        this.tracks.set(key, { key, dir, stage: frame?.stage ?? null, samples: [] });
      }
      this.tracks.get(key).samples.push({ t, energy, duration, packets });
    }
  }

  /** Sound in [from, to]; the first sample of a track counts from zero. */
  measure(dir, from, to = Date.now()) {
    const out = {
      soundMs: 0, firstSoundAt: null, lastSoundAt: null, maxRms: 0,
      audioMs: 0, samples: 0, maxGapMs: 0, tracks: 0,
    };
    for (const track of this.tracks.values()) {
      if (track.dir !== dir) continue;
      let prev = { t: null, energy: 0, duration: 0 };
      let used = 0;
      for (const s of track.samples) {
        const before = prev;
        prev = s;
        // An interval that only partly overlaps the start is left out.
        if (s.t > to || (before.t ?? s.t) < from) continue;
        used += 1;
        if (before.t !== null) out.maxGapMs = Math.max(out.maxGapMs, s.t - before.t);
        const dur = s.duration - before.duration;
        if (dur <= 0) continue;
        const rms = Math.sqrt(Math.max(0, s.energy - before.energy) / dur);
        out.audioMs += dur * 1000;
        out.maxRms = Math.max(out.maxRms, rms);
        if (rms > SOUND_RMS) {
          out.soundMs += dur * 1000;
          out.firstSoundAt = Math.min(out.firstSoundAt ?? Infinity, s.t);
          out.lastSoundAt = Math.max(out.lastSoundAt ?? 0, s.t);
        }
      }
      out.samples += used;
      if (used) out.tracks += 1;
    }
    out.maxRms = Number(out.maxRms.toFixed(5));
    out.soundMs = Math.round(out.soundMs);
    out.audioMs = Math.round(out.audioMs);
    return out;
  }

  stageFrameAfter(t) {
    return this.frames.filter((f) => f.stage && f.t >= t).at(-1) ?? null;
  }

  /** First time a track that started after `t` received audio packets. */
  newInboundAt(t) {
    const times = [...this.tracks.values()]
      .filter((tr) => tr.dir === "r" && tr.samples[0].t >= t)
      .map((tr) => tr.samples.find((s) => s.packets > 0)?.t)
      .filter(Boolean);
    return times.length ? Math.max(...times) : null;
  }
}

/* ------------------------------------------------------------------ */
/* Launch                                                              */
/* ------------------------------------------------------------------ */

/** Continuous 3-tone WAV: unlike the default beep it has no quiet gaps. */
function writeTone(file) {
  const rate = 48000;
  const count = rate * 2;
  const buf = Buffer.alloc(44 + count * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + count * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) {
    const s = [300, 700, 1100].reduce(
      (sum, hz) => sum + Math.sin((2 * Math.PI * hz * i) / rate), 0);
    buf.writeInt16LE(Math.round((s / 3) * 12000), 44 + i * 2);
  }
  fs.writeFileSync(file, buf);
}

/**
 * A private display alone is not enough: over the session bus the app would
 * still reach the real desktop, such as its global shortcut dialog.
 */
function isolatedEnv(display, home) {
  const runtimeDir = path.join(home, "runtime");
  fs.mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
  const {
    WAYLAND_DISPLAY: _wayland, WAYLAND_SOCKET: _socket, XAUTHORITY: _xauth, ...env
  } = process.env;
  return {
    ...env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_RUNTIME_DIR: runtimeDir,
    XDG_SESSION_TYPE: "x11",
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(runtimeDir, "no-bus")}`,
    DISPLAY: display,
    CREW_OZONE: "x11",
  };
}

async function launch({ display, home, port, audioFile }) {
  const args = [
    path.join(ROOT, "electron", "main.cjs"),
    `--width=${VIEWPORT.width}`,
    `--height=${VIEWPORT.height}`,
    "--disable-gpu",
    "--mute-audio",
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    ...(audioFile ? [`--use-file-for-fake-audio-capture=${audioFile}`] : []),
    // Both windows share one display; keep the covered one sampling on time.
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    ...(process.env.CI || process.env.CREW_QA_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
    `--remote-debugging-port=${port}`,
  ];
  const child = spawn(path.join(ROOT, "node_modules", ".bin", "electron"), args, {
    cwd: ROOT,
    env: isolatedEnv(display, home),
    stdio: "ignore",
  });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = targets.find((t) => t.type === "page" && MAIN_PAGE.test(t.url));
      if (page) return { child, page };
    } catch {
      // Not up yet.
    }
    await sleep(150);
  }
  await stopChild(child);
  throw new Error("The app did not start in time");
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  for (let i = 0; i < 30 && child.exitCode === null; i++) await sleep(100);
  if (child.exitCode === null) child.kill("SIGKILL");
}

async function freeQaPort() {
  for (;;) {
    const port = await freePort();
    if (!FORBIDDEN_PORTS.has(port)) return port;
  }
}

function makeSeeds() {
  const suffix = crypto.randomBytes(4).toString("hex");
  const seed = seedState();
  const [crew] = JSON.parse(seed["crew.crews.v1"]);
  const shared = {
    ...seed,
    "crew.crews.v1": JSON.stringify([{
      ...crew,
      room: `crew-ui-qa-mute-${suffix}`,
      password: `qa-mute-pass-${suffix}`,
    }]),
  };
  const session = JSON.parse(seed["crew.session.v1"]);
  return {
    a: shared,
    b: {
      ...shared,
      "crew.session.v1": JSON.stringify({ ...session, displayName: "Bella" }),
      "crew.muteHotkey.v1": JSON.stringify({
        enabled: true, accelerator: "CommandOrControl+Shift+M",
      }),
      // Noise suppression would treat a steady test tone as noise.
      "crew.audioFilters.v1": JSON.stringify({
        echoCancellation: false, noiseSuppression: false, autoGain: false,
        noiseGate: false, compressor: false, limiter: false, proAudio: false,
      }),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Peer B controls (real clicks and keys)                              */
/* ------------------------------------------------------------------ */

const control = (label) => `.controls button[aria-label="${label}"]`;
const hasText = (selector, text) =>
  `[...document.querySelectorAll(${JSON.stringify(selector)})].some((e) => e.textContent.trim() === ${JSON.stringify(text)})`;

function makeControls(cdp, watch) {
  let nameSeq = 0;
  const must = async (expr, what, ms = 8000) => {
    if (!(await waitFor(cdp, expr, ms))) throw new Error(`Timed out: ${what}`);
  };
  const micLabel = () => cdp.eval(
    `[...document.querySelectorAll(".controls button")].map((b) => b.getAttribute("aria-label")).find((l) => /microphone/.test(l || "")) || null`);
  const clickMic = async (from, to) => {
    await must(`document.querySelector(${JSON.stringify(control(from))})`, `mic button "${from}"`);
    const at = Date.now();
    await clickElement(cdp, control(from));
    await must(`document.querySelector(${JSON.stringify(control(to))})`, `mic button "${to}"`);
    return at;
  };
  const setMic = async (live) => {
    const label = await micLabel();
    if (live && label !== MIC_MUTE) return clickMic(label, MIC_MUTE);
    if (!live && label === MIC_MUTE) return clickMic(MIC_MUTE, MIC_UNMUTE);
    if (!live && label === MIC_ON) {
      await clickMic(MIC_ON, MIC_MUTE);
      return clickMic(MIC_MUTE, MIC_UNMUTE);
    }
    return Date.now();
  };
  const cameraOn = () => cdp.eval(`Boolean(document.querySelector(${JSON.stringify(control("Camera off"))}))`);
  const clickCamera = async (on) => {
    if ((await cameraOn()) === on) throw new Error(`Camera is already ${on ? "on" : "off"}`);
    await must(`JSON.parse(localStorage.getItem("crew.videoDevices.v1") || "[]").length > 0`, "camera list", 15000);
    const at = Date.now();
    await clickElement(cdp, control(on ? "Camera on" : "Camera off"));
    await must(`document.querySelector(${JSON.stringify(control(on ? "Camera off" : "Camera on"))})`, "camera button change");
    return at;
  };
  const inSettings = async (selector, text) => {
    await clickElement(cdp, '.sidebar__controls button[aria-haspopup="dialog"]');
    await must(`document.querySelector(".settings-popup")`, "settings");
    const at = Date.now();
    await clickByText(cdp, selector, text, { exact: true });
    await clickElement(cdp, 'button[aria-label="Close settings"]');
    return at;
  };
  const theme = async () => {
    const dark = await cdp.eval(`localStorage.getItem("crew.themeMode.v1") === "dark"`);
    return inSettings("#settings-section-appearance .theme-mode-btn", dark ? "Light" : "Dark");
  };
  const layout = (label) => inSettings("#settings-section-video .theme-mode-btn", label);
  const rename = async () => {
    await clickElement(cdp, 'button[aria-label="Change display name"]');
    await must(`document.querySelector('input[aria-label="Display name"]')`, "name field");
    await fillInput(cdp, 'input[aria-label="Display name"]', `Bella ${++nameSeq}`);
    const at = Date.now();
    await clickByText(cdp, ".name-edit button", "Save", { exact: true });
    return at;
  };
  const popOut = async () => {
    const at = Date.now();
    await clickByText(cdp, ".controls button", "Pop out", { exact: true });
    await must(hasText(".controls button", "Dock stage"), "pop-out window", 10000);
    return at;
  };
  const dock = async () => {
    const at = Date.now();
    await clickByText(cdp, ".controls button", "Dock stage", { exact: true });
    await must(hasText(".controls button", "Pop out"), "re-dock", 10000);
    return at;
  };
  const isPopped = () => cdp.eval(hasText(".controls button", "Dock stage"));
  const rejoin = async () => {
    await clickByText(cdp, ".controls button", "Leave channel", { exact: true });
    await must(`!document.querySelector(".sidebar .channel--active")`, "leave");
    const at = Date.now();
    await clickByText(cdp, ".sidebar .channel", "General");
    await must(`document.querySelector(".sidebar .channel--active")`, "join");
    return at;
  };
  /**
   * Retry only shows while a join is stuck, so the new guest frame is paused
   * until it appears. The mic is set during that wait.
   */
  const retry = async (live) => {
    watch.holdFrames = true;
    try {
      const heldBefore = watch.heldCount;
      await rejoin();
      await setMic(live);
      await must(`document.querySelector(".ctrl--retry")`, "Retry button", 15000);
      if (watch.heldCount === heldBefore) throw new Error("The join was not held back");
    } finally {
      watch.holdFrames = false;
    }
    const at = Date.now();
    await clickElement(cdp, ".ctrl--retry");
    return at;
  };
  const MODS = { ctrl: 2, shift: 8 };
  const key = (type, k, code, vk, modifiers) =>
    cdp.send("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: vk, modifiers });
  const holdKey = async () => {
    const at = Date.now();
    await key("rawKeyDown", "Control", "ControlLeft", 17, MODS.ctrl);
    await key("rawKeyDown", "Shift", "ShiftLeft", 16, MODS.ctrl | MODS.shift);
    await key("rawKeyDown", "M", "KeyM", 77, MODS.ctrl | MODS.shift);
    return at;
  };
  const releaseKey = async () => {
    const at = Date.now();
    await key("keyUp", "M", "KeyM", 77, MODS.ctrl | MODS.shift);
    await key("keyUp", "Shift", "ShiftLeft", 16, MODS.ctrl);
    await key("keyUp", "Control", "ControlLeft", 17, 0);
    return at;
  };
  return {
    micLabel, clickMic, setMic, cameraOn, clickCamera, theme, layout, rename,
    popOut, dock, isPopped, rejoin, retry, holdKey, releaseKey,
  };
}

/* ------------------------------------------------------------------ */
/* Checks                                                              */
/* ------------------------------------------------------------------ */

async function until(fn, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = fn();
    if (value) return value;
    await sleep(50);
  }
  return null;
}

function makeChecks({ listen, talk, ui }) {
  const heardAfter = (from, ms = 10000) => until(() => {
    const m = listen.measure("r", from);
    return m.firstSoundAt ? m : null;
  }, ms);

  /** Unmute, require sound, mute again: a silent result needs a live path. */
  const controlSound = async () => {
    const at = await ui.setMic(true);
    const heard = await heardAfter(at);
    await sleep(500);
    await ui.setMic(false);
    await sleep(1500);
    return heard ? heard.firstSoundAt - at : null;
  };

  const waitRejoin = async (from) => {
    const frame = await until(() => talk.stageFrameAfter(from), 15000);
    if (!frame) return { frame: null, audioAt: null };
    const audioAt = await until(() => listen.newInboundAt(frame.t), REJOIN_TIMEOUT_MS);
    return { frame, audioAt };
  };

  const silence = (from, to) => {
    const heard = listen.measure("r", from, to);
    const sent = talk.measure("s", from, to);
    return {
      ok: heard.soundMs === 0 && sent.soundMs === 0,
      windowMs: to - from, heard, sent,
    };
  };

  const describe = ({ frame, audioAt }, from) => ({
    reloaded: Boolean(frame),
    startedMuted: frame?.mute ?? null,
    rejoinMs: audioAt ? audioAt - from : null,
  });

  const muted = async (action) => {
    await ui.setMic(false);
    await sleep(1500);
    const from = await action();
    const join = await waitRejoin(from);
    await sleep(SILENCE_AFTER_MS + 200);
    const quiet = silence(from, Date.now());
    const label = await ui.micLabel();
    const controlMs = await controlSound();
    return {
      ok: quiet.ok && Boolean(join.audioAt) && label === MIC_UNMUTE &&
        controlMs !== null && quiet.heard.samples > 0 && quiet.sent.samples > 0,
      ...describe(join, from), micLabel: label, controlHeardAfterMs: controlMs, ...quiet,
    };
  };

  const unmuted = async (action) => {
    const live = await ui.setMic(true);
    if (!(await heardAfter(live))) return { ok: false, reason: "no sound before the action" };
    await sleep(1500);
    const from = await action();
    const join = await waitRejoin(from);
    const heard = join.frame && (await heardAfter(join.frame.t, REJOIN_TIMEOUT_MS));
    const label = await ui.micLabel();
    await sleep(2000);
    const after = heard ? listen.measure("r", heard.firstSoundAt) : null;
    return {
      ok: Boolean(heard) && label === MIC_MUTE && after.soundMs > 1500,
      ...describe(join, from),
      soundBackMs: heard ? heard.firstSoundAt - from : null,
      soundInNext2sMs: after?.soundMs ?? 0, micLabel: label,
    };
  };

  return { heardAfter, controlSound, waitRejoin, silence, muted, unmuted, describe };
}

function actionsFor(ui, live) {
  return [
    ["camera on", () => ui.clickCamera(true), async () => (await ui.cameraOn()) && ui.clickCamera(false)],
    ["camera off", () => ui.clickCamera(false), async () => !(await ui.cameraOn()) && ui.clickCamera(true)],
    ["theme change", ui.theme],
    ["display name change", ui.rename],
    ["pop-out", ui.popOut, async () => (await ui.isPopped()) && ui.dock()],
    ["re-dock", ui.dock, async () => !(await ui.isPopped()) && ui.popOut()],
    ["Retry", () => ui.retry(live)],
  ];
}

function buildCases(ctx) {
  const { ui, listen, talk, checks, cdpB, outDir } = ctx;
  const settle = async (prepare) => {
    if (await prepare?.()) await sleep(9000);
  };
  const list = [];
  const add = (group, name, run, info = false) => list.push({ group, name, run, info });

  add("first", "first mic enable, then mute", async () => {
    if ((await ui.micLabel()) !== MIC_ON) {
      const joined = await ui.rejoin();
      await checks.waitRejoin(joined);
    }
    const before = checks.silence(Date.now() - 3000, Date.now());
    const on = await ui.clickMic(MIC_ON, MIC_MUTE);
    const heard = await checks.heardAfter(on, REJOIN_TIMEOUT_MS);
    if (!heard) return { ok: false, reason: "never heard" };
    await sleep(4000);
    const loud = listen.measure("r", heard.firstSoundAt);
    const sent = talk.measure("s", heard.firstSoundAt);
    const off = await ui.clickMic(MIC_MUTE, MIC_UNMUTE);
    await sleep(SILENCE_AFTER_MS + MUTE_TAIL_MS);
    const tail = listen.measure("r", off);
    const quiet = checks.silence(off + MUTE_TAIL_MS, Date.now());
    return {
      ok: before.heard.soundMs === 0 && loud.soundMs > 3000 && quiet.ok &&
        loud.maxGapMs <= MAX_SAMPLE_GAP_MS * 2 && quiet.heard.audioMs > 4000,
      soundAfterMs: heard.firstSoundAt - on, loud, sentWhileLoud: sent,
      lastSoundAfterMuteMs: tail.lastSoundAt ? tail.lastSoundAt - off : 0, ...quiet,
    };
  });

  for (const [name, action, prepare] of actionsFor(ui, false)) {
    add("muted", `muted: ${name}`, async () => {
      await ui.setMic(false);
      await settle(prepare);
      return checks.muted(action);
    });
  }
  for (const [name, action, prepare] of actionsFor(ui, true)) {
    add("unmuted", `unmuted: ${name}`, async () => {
      await ui.setMic(true);
      await settle(prepare);
      return checks.unmuted(action);
    });
  }

  const afterRelease = async (released, joinFrom) => {
    const join = joinFrom ? await checks.waitRejoin(joinFrom) : null;
    await sleep(SILENCE_AFTER_MS + MUTE_TAIL_MS);
    const tail = listen.measure("r", released);
    const quiet = checks.silence(released + MUTE_TAIL_MS, Date.now());
    const label = await ui.micLabel();
    const controlMs = await checks.controlSound();
    return {
      ok: quiet.ok && label === MIC_UNMUTE && controlMs !== null && (!join || Boolean(join.audioAt)),
      ...(join ? checks.describe(join, joinFrom) : {}),
      releasedBeforeRejoinMs: join?.audioAt ? join.audioAt - released : null,
      lastSoundAfterReleaseMs: tail.lastSoundAt ? tail.lastSoundAt - released : 0,
      micLabel: label, controlHeardAfterMs: controlMs, ...quiet,
    };
  };
  add("hold", "hold-to-talk: heard while held, silent after release", async () => {
    await ui.setMic(false);
    await sleep(1500);
    const down = await ui.holdKey();
    await sleep(3000);
    const held = listen.measure("r", down);
    const result = await afterRelease(await ui.releaseKey(), null);
    return {
      ...result, ok: result.ok && held.soundMs > 2000,
      heardAfterMs: held.firstSoundAt ? held.firstSoundAt - down : null, heldSoundMs: held.soundMs,
    };
  });
  add("hold", "hold-to-talk: release during a camera reload", async () => {
    await ui.setMic(false);
    await sleep(1500);
    const down = await ui.holdKey();
    const heard = await checks.heardAfter(down);
    const from = await ui.clickCamera(!(await ui.cameraOn()));
    await until(() => talk.stageFrameAfter(from), 15000);
    const result = await afterRelease(await ui.releaseKey(), from);
    return { ...result, ok: result.ok && Boolean(heard) && result.releasedBeforeRejoinMs > 0 };
  });
  add("hold", "hold-to-talk: first mic enable, released during its reload", async () => {
    const joined = await ui.rejoin();
    await sleep(8000);
    const label = await ui.micLabel();
    const down = await ui.holdKey();
    await sleep(400);
    const result = await afterRelease(await ui.releaseKey(), down);
    return {
      ...result, ok: result.ok && label === MIC_ON && result.releasedBeforeRejoinMs > 0,
      joinedBeforeMs: down - joined,
    };
  });

  for (const name of ["Grid", "Tiles"]) {
    add("popout", `pop-out opens in ${name} layout`, async () => {
      await ui.setMic(false);
      if (await ui.isPopped()) await ui.dock();
      // Two cameras, so the picture shows where the layout puts them.
      for (const side of [ctx.uiA, ui]) {
        if (!(await side.cameraOn())) await side.clickCamera(true);
      }
      const layoutId = name.toLowerCase();
      await ui.layout(await ctx.layoutLabel(layoutId));
      await sleep(9000);
      const from = await ui.popOut();
      const join = await checks.waitRejoin(from);
      await sleep(SILENCE_AFTER_MS);
      const quiet = checks.silence(from, Date.now());
      const popped = await ui.isPopped();
      const page = [...talk.sessions].find(([, t]) => t.type === "page" && !MAIN_PAGE.test(t.url));
      const guest = join.frame && (await talk.send("Runtime.evaluate", {
        returnByValue: true,
        expression: `(() => { const g = document.querySelector("#gridlayout"); return {
          columns: g ? getComputedStyle(g).gridTemplateColumns : null,
          width: innerWidth, height: innerHeight,
          videos: [...document.querySelectorAll("video")].filter((v) => v.videoWidth > 0)
            .map((v) => v.getBoundingClientRect()).filter((r) => r.width > 20 && r.height > 20)
            .map((r) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) })),
        }; })()`,
      }, join.frame.sessionId)).result?.value;
      const [v1, v2] = guest?.videos ?? [];
      const placed = guest?.videos?.length === 2 && (name === "Grid"
        ? Math.abs(v1.y - v2.y) < 5 && Math.abs(v1.x - v2.x) > 100
        : Math.abs(v1.x - v2.x) < 5 && Math.abs(v1.y - v2.y) > 50);
      let shot = null;
      if (page) {
        const png = await talk.send("Page.captureScreenshot", { format: "png" }, page[0]);
        shot = path.join(outDir, `popout-${layoutId}.png`);
        fs.writeFileSync(shot, Buffer.from(png.data, "base64"));
      }
      await ui.dock();
      await sleep(5000);
      const columns = guest?.columns?.trim().split(/\s+/).length ?? 0;
      return {
        ok: popped && Boolean(page) && Boolean(join.audioAt) && quiet.ok &&
          columns === (name === "Grid" ? 2 : 1) && placed,
        placed,
        ...checks.describe(join, from), urlLength: join.frame?.urlLength ?? null,
        guest, columns, screenshot: shot && path.relative(ROOT, shot), ...quiet,
      };
    });
  }

  // Comparison only: the same actions with `&mute` removed from the address
  // that this test instance loads. Sound here is the old gap, not a failure.
  for (const [name, action, prepare] of actionsFor(ui, false).slice(0, 4)) {
    add("nomute", `without &mute: ${name}`, async () => {
      await ui.setMic(false);
      await settle(prepare);
      await cdpB.eval(`(() => {
        if (!window.__qaSetAttribute) {
          const native = Element.prototype.setAttribute;
          window.__qaSetAttribute = native;
          Element.prototype.setAttribute = function (key, value) {
            let next = value;
            if (window.__qaStripMute && key === "src" && this.tagName === "IFRAME") {
              const url = new URL(value, location.href);
              if (url.searchParams.has("group")) { url.searchParams.delete("mute"); next = url.toString(); }
            }
            return native.call(this, key, next);
          };
        }
        window.__qaStripMute = true;
      })()`);
      try {
        const r = await checks.muted(action);
        return { ...r, measured: r.startedMuted === false, leaked: r.heard.soundMs > 0 || r.sent.soundMs > 0 };
      } finally {
        await cdpB.eval(`window.__qaStripMute = false`);
      }
    }, true);
  }
  return list.filter((c) => OPTS.only.includes(c.group));
}

/* ------------------------------------------------------------------ */
/* Runner                                                              */
/* ------------------------------------------------------------------ */

async function attempt(run) {
  try {
    return await run();
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function runCases(cases, report) {
  for (const item of cases) {
    const runs = [await attempt(item.run)];
    if (!runs[0].ok && !item.info) runs.push(await attempt(item.run));
    const ok = runs[0].ok;
    const flaky = !ok && Boolean(runs[1]?.ok);
    const word = item.info ? (runs[0].measured ? "INFO" : "NOT MEASURED") : ok ? "PASS" : flaky ? "FLAKY" : "FAIL";
    log(`${word}  ${item.name}`);
    runs.forEach((r, i) => log(`   run ${i + 1}: ${JSON.stringify(r)}`));
    report.cases.push({ group: item.group, name: item.name, result: word, runs });
  }
}

async function main() {
  fs.mkdirSync(OPTS.outDir, { recursive: true });
  const display = findFreeDisplay();
  const homes = [tempRoot(), tempRoot()];
  const audioFile = OPTS.beep ? null : path.join(homes[1], "tone.wav");
  if (audioFile) writeTone(audioFile);
  const report = { startedAt: new Date().toISOString(), soundRms: SOUND_RMS, cases: [] };
  const children = [];
  const sockets = [];
  const watches = [];
  let failed = true;
  try {
    children.push(await startXvfb(display));
    const peers = [];
    for (const [i, side] of ["A", "B"].entries()) {
      const port = await freeQaPort();
      const app = await launch({ display, home: homes[i], port, audioFile });
      children.push(app.child);
      const cdp = await connectCdp(app.page.webSocketDebuggerUrl);
      sockets.push(cdp.ws);
      await cdp.send("Page.enable");
      await waitForDocument(cdp);
      const watch = new MediaWatch(side);
      await watch.start(port);
      sockets.push(watch.ws);
      watches.push(watch);
      peers.push({ cdp, watch });
    }
    const [a, b] = peers;
    await b.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    const seeds = makeSeeds();
    await applySeedAndReload(a.cdp, seeds.a);
    await applySeedAndReload(b.cdp, seeds.b);
    for (const { cdp, watch } of peers) {
      if (!(await waitFor(cdp, `document.querySelector('.controls__live[data-on="true"]')`, 40000))) {
        throw new Error(`Peer ${watch.side} did not connect to VDO.Ninja`);
      }
    }
    await sleep(6000);
    const ui = makeControls(b.cdp, b.watch);
    const ctx = {
      ui, uiA: makeControls(a.cdp, a.watch), listen: a.watch, talk: b.watch, cdpB: b.cdp, outDir: OPTS.outDir,
      checks: makeChecks({ listen: a.watch, talk: b.watch, ui }),
      layoutLabel: async (id) => {
        const src = fs.readFileSync(path.join(ROOT, "src", "lib", "vdo.ts"), "utf8");
        const label = src.match(new RegExp(`id: "${id}",\\s*label: "([^"]+)"`))?.[1];
        if (!label) throw new Error(`No layout label for ${id}`);
        return JSON.parse(`"${label}"`);
      },
    };
    await runCases(buildCases(ctx), report);
    failed = report.cases.some((c) => !["PASS", "INFO"].includes(c.result));
  } catch (err) {
    report.error = String(err?.message || err);
    console.error(`Mute check error: ${report.error}`);
  } finally {
    for (const ws of sockets) ws.close();
    for (const child of children.reverse()) await stopChild(child);
    if (!OPTS.keepTemp) {
      for (const home of homes) fs.rmSync(home, { recursive: true, force: true });
    }
    // Raw counters for a closer look; they hold no addresses or names.
    const raw = watches.map((w) => ({ side: w.side, tracks: [...w.tracks.values()] }));
    fs.writeFileSync(path.join(OPTS.outDir, "samples.json"), JSON.stringify(raw));
    fs.writeFileSync(path.join(OPTS.outDir, "report.json"), JSON.stringify(report, null, 2));
  }
  log(`MUTE CHECK ${failed ? "FAIL" : "PASS"}`);
  process.exit(failed ? 1 : 0);
}

await main();
