#!/usr/bin/env node
/**
 * Isolated Electron UI QA pipeline (headless, self-contained, no new deps).
 *
 * What it does:
 *   - spawns a private Xvfb display + isolated HOME profile (never touches
 *     the owner's app, profile, or display)
 *   - launches the built Electron app on a random CDP port
 *   - seeds deterministic fake state through localStorage (no secrets/rooms)
 *   - runs per-scenario DOM geometry assertions (the stage/4-crow area,
 *     tiles preset, code/build room panel, chat layout, viewports)
 *   - captures screenshots into `qa-out/` and compares the deterministic
 *     stage crop against committed baselines under `scripts/ui-qa/baselines/`
 *   - fails non-zero on failed assertions, page exceptions, or visual diffs
 *
 * Usage:
 *   npm run qa:ui                    # build + run QA
 *   npm run qa:ui:update             # refresh visual baselines
 *   node scripts/ui-qa.mjs --help
 *
 * Requirements: Linux with Xvfb + a built `dist/` (npm run build).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_DIR = path.join(ROOT, "scripts", "ui-qa", "baselines");
const USAGE = `Usage: node scripts/ui-qa.mjs [options]

Options:
  --out <dir>            Artifact output dir (default: qa-out)
  --update-baselines     Overwrite committed visual baselines
  --keep-temp            Keep the isolated profile dir on exit
  --help, -h             Show this help

The pipeline always launches its own private Xvfb display and isolated HOME.
It never attaches to the live app profile or its CDP port.`;

function parseArgs(argv) {
  const out = {
    outDir: path.join(ROOT, "qa-out"),
    updateBaselines: false,
    keepTemp: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === "--update-baselines") {
      out.updateBaselines = true;
    } else if (arg === "--keep-temp") {
      out.keepTemp = true;
    } else if (arg === "--out") {
      const val = argv[++i];
      if (!val) throw new Error(`--out needs a directory\n${USAGE}`);
      out.outDir = path.resolve(ROOT, val);
    } else {
      throw new Error(`Unknown argument: ${arg}\n${USAGE}`);
    }
  }
  return out;
}

const OPTS = parseArgs(process.argv.slice(2));
const MAIN_PAGE = /\/dist\/index\.html$/;
const VIEWPORT = { width: 1440, height: 900 };
const SETTLE_MS = 350;

function log(...args) {
  console.log(...args);
}

function assert(condition, message, details) {
  return {
    ok: Boolean(condition),
    name: message,
    ...(details !== undefined ? { detail: details } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Xvfb + Electron lifecycle                                           */
/* ------------------------------------------------------------------ */

function findFreeDisplay() {
  for (let n = 140; n < 190; n++) {
    if (!fs.existsSync(`/tmp/.X11-unix/X${n}`)) return `:${n}`;
  }
  throw new Error("No free X display number found (140-189)");
}

function startXvfb(display) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "Xvfb",
      [display, "-screen", "0", "1920x1080x24", "-nolisten", "tcp"],
      { stdio: "ignore" },
    );
    child.once("error", (err) =>
      reject(
        new Error(
          `Couldn't start Xvfb (${err.code || err.message}). Install xvfb or run under xvfb-run.`,
        ),
      ),
    );
    const num = display.slice(1);
    const sock = `/tmp/.X11-unix/X${num}`;
    const deadline = Date.now() + 4000;
    const poll = () => {
      if (fs.existsSync(sock)) return resolve(child);
      if (Date.now() > deadline) {
        try {
          child.kill("SIGKILL");
        } catch {}
        return reject(new Error(`Xvfb ${display} did not become ready`));
      }
      setTimeout(poll, 50);
    };
    poll();
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function tempRoot() {
  const preferred = "/tmp/opencode";
  const base = fs.existsSync(preferred) ? preferred : os.tmpdir();
  return fs.mkdtempSync(path.join(base, "crew-ui-qa-"));
}

async function launchApp({ display, home, port }) {
  const electron = path.join(ROOT, "node_modules", ".bin", "electron");
  if (!fs.existsSync(electron)) {
    throw new Error("Electron binary not found — run npm install first.");
  }
  const args = [
    path.join(ROOT, "electron", "main.cjs"),
    `--width=${VIEWPORT.width}`,
    `--height=${VIEWPORT.height}`,
    "--disable-gpu",
    "--mute-audio",
    `--remote-debugging-port=${port}`,
  ];
  const child = spawn(electron, args, {
    cwd: ROOT,
    env: {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: path.join(home, ".config"),
      DISPLAY: display,
      CREW_OZONE: "x11",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (d) => (logs += String(d)));
  child.stderr.on("data", (d) => (logs += String(d)));

  const deadline = Date.now() + 15000;
  let page = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Electron exited early (${child.exitCode}):\n${logs.slice(-2000)}`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`);
      const targets = await res.json();
      page = targets.find(
        (t) => t.type === "page" && typeof t.url === "string" && MAIN_PAGE.test(t.url),
      );
      if (page) break;
    } catch {
      // CDP not up yet.
    }
    await sleep(150);
  }
  if (!page) {
    try {
      child.kill("SIGTERM");
    } catch {}
    throw new Error(`Timed out waiting for app CDP page:\n${logs.slice(-2000)}`);
  }
  return { child, page, logs: () => logs };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/* ------------------------------------------------------------------ */
/* Minimal CDP client                                                  */
/* ------------------------------------------------------------------ */

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) entry.reject(new Error(`${entry.method}: ${msg.error.message}`));
        else entry.resolve(msg.result || {});
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) || []) fn(msg.params || {});
      }
    });
    ws.addEventListener("close", () => {
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`CDP socket closed during ${entry.method}`));
      }
      this.pending.clear();
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}, timeoutMs = 10000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { method, resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      const text =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        "evaluation failed";
      throw new Error(`Runtime.evaluate failed: ${text}`);
    }
    return res.result?.value;
  }
}

async function connectCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("CDP WebSocket timeout")), 5000);
    ws.addEventListener(
      "open",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
    ws.addEventListener(
      "error",
      () => {
        clearTimeout(timer);
        reject(new Error("CDP WebSocket failed"));
      },
      { once: true },
    );
  });
  return new CDP(ws);
}

/* ------------------------------------------------------------------ */
/* PNG decode + visual diff (8-bit RGB/RGBA, non-interlaced)           */
/* ------------------------------------------------------------------ */

function decodePng(buf) {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) {
    throw new Error("Not a PNG");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    offset += 12 + len;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(
      `Unsupported PNG (depth=${bitDepth} color=${colorType} interlace=${interlace})`,
    );
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const row = raw.subarray(pos, pos + stride);
    pos += stride;
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= channels ? prev[x - channels] : 0;
      let val = row[x];
      if (filter === 1) val += a;
      else if (filter === 2) val += b;
      else if (filter === 3) val += (a + b) >> 1;
      else if (filter === 4) val += paeth(a, b, c);
      cur[x] = val & 0xff;
    }
  }
  return { width, height, channels, data: out };
}

function diffPngs(aBuf, bBuf, { channelTolerance = 12 } = {}) {
  const a = decodePng(aBuf);
  const b = decodePng(bBuf);
  if (a.width !== b.width || a.height !== b.height) {
    return {
      sameSize: false,
      diffPct: 100,
      detail: `${a.width}x${a.height} vs ${b.width}x${b.height}`,
    };
  }
  const total = a.width * a.height;
  let changed = 0;
  let sumAbs = 0;
  for (let i = 0; i < total; i++) {
    const ia = i * a.channels;
    const ib = i * b.channels;
    const dr = Math.abs(a.data[ia] - b.data[ib]);
    const dg = Math.abs(a.data[ia + 1] - b.data[ib + 1]);
    const db = Math.abs(a.data[ia + 2] - b.data[ib + 2]);
    const d = Math.max(dr, dg, db);
    sumAbs += d;
    if (d > channelTolerance) changed++;
  }
  return {
    sameSize: true,
    width: a.width,
    height: a.height,
    changedPixels: changed,
    totalPixels: total,
    diffPct: (changed / total) * 100,
    meanAbsDiff: sumAbs / total,
  };
}

/* ------------------------------------------------------------------ */
/* Seeding + DOM helpers                                               */
/* ------------------------------------------------------------------ */

function seedState(overrides = {}) {
  const now = Date.now();
  const fixedTime = Date.UTC(2026, 0, 15, 18, 30);
  const channels = overrides.channels ?? [
    { id: "general", name: "General", mode: "video" },
    { id: "hangout", name: "Hangout", mode: "video" },
    { id: "voice", name: "Voice", mode: "voice" },
    { id: "afk", name: "AFK", mode: "idle" },
  ];
  const crew = {
    id: "qa-crew",
    name: "Crew Hangout",
    room: "crew-ui-qa-fake-room",
    password: "qa-fake-password",
    owned: true,
    channels,
    customChannels: [],
  };
  const seed = {
    "crew.session.v1": JSON.stringify({
      local: true,
      displayName: "Alex",
      expiresAt: now + 365 * 86400000,
    }),
    "crew.crews.v1": JSON.stringify([crew]),
    "crew.activeCrew.v1": crew.id,
    "crew.lastChannel.v1": JSON.stringify({
      [crew.id]: overrides.lastChannel ?? "general",
    }),
    "crew.themeMode.v1": "dark",
    "crew.accent.v1": "green",
    "crew.layoutPreset.v1": overrides.layout ?? "stack",
    "crew.chatHistory.v1": JSON.stringify(
      overrides.chatHistory ?? {
        [`${crew.id}:general`]: [
          {
            id: 1,
            text: "Game night is on — bring snacks.",
            from: "Maya",
            self: false,
            time: fixedTime,
          },
          {
            id: 2,
            text: "I'll queue up a playlist.",
            from: "Alex",
            self: true,
            time: fixedTime + 60000,
          },
        ],
      },
    ),
  };
  return seed;
}

async function applySeedAndReload(cdp, seed, viewport = VIEWPORT) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "dark" }],
  });
  await cdp.eval(
    `(() => {
      localStorage.clear();
      const seed = ${JSON.stringify(seed)};
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
      window.__qaOld = true;
    })()`,
  );
  await cdp.send("Page.reload");
  await waitForPage(cdp);
}

async function waitForDocument(cdp) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    try {
      const ready = await cdp.eval(
        `document.readyState === "complete" && Boolean(document.body)`,
      );
      if (ready) return;
    } catch {
      // context mid-navigation
    }
    await sleep(100);
  }
  throw new Error("App document did not become ready");
}

async function waitForPage(cdp) {
  const deadline = Date.now() + 12000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      ready = await cdp.eval(
        `!window.__qaOld && document.readyState === "complete" && Boolean(document.querySelector(".shell"))`,
      );
      if (ready) break;
    } catch {
      // context mid-navigation
    }
    await sleep(100);
  }
  if (!ready) {
    let diag = "";
    try {
      diag = await cdp.eval(
        `JSON.stringify({ href: location.href, ready: document.readyState, title: document.title, body: (document.body?.innerText || "").slice(0, 300) })`,
      );
    } catch {}
    throw new Error(`App shell did not render after reload: ${diag}`);
  }
  await cdp.eval(
    `(() => {
      if (!document.head) return;
      let s = document.getElementById("qa-freeze-style");
      if (!s) {
        s = document.createElement("style");
        s.id = "qa-freeze-style";
        s.textContent = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}";
        document.head.appendChild(s);
      }
    })()`,
  );
  await cdp.eval(`document.fonts && document.fonts.ready`);
  await waitForImages(cdp);
  await sleep(SETTLE_MS);
}

async function waitForImages(cdp) {
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    try {
      const done = await cdp.eval(
        `[...document.images].every((img) => img.complete)`,
      );
      if (done) break;
    } catch {
      // ignore
    }
    await sleep(100);
  }
}

async function screenshot(cdp, clip) {
  const params = { format: "png" };
  if (clip) {
    params.clip = { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: 1 };
  }
  const res = await cdp.send("Page.captureScreenshot", params, 15000);
  return Buffer.from(res.data, "base64");
}

/** Collect stage/backdrop metrics. */
async function readStageMetrics(cdp) {
  const json = await cdp.eval(`JSON.stringify((() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
    };
    const stage = document.querySelector(".stage");
    const stageRect = rect(stage);
    const frame = stage ? stage.querySelector(".stage__frame") : null;
    const bg = stage ? stage.querySelector(".stage__slots-bg") : null;
    const bgCs = bg ? getComputedStyle(bg) : null;
    const bgImg = bg && bg.tagName === "IMG" ? { complete: bg.complete, naturalWidth: bg.naturalWidth, naturalHeight: bg.naturalHeight } : null;
    const tiles = document.querySelector(".stage__tiles");
    const tilesCs = tiles ? getComputedStyle(tiles) : null;
    const bgIndex = stage && bg ? Array.from(stage.children).indexOf(bg) : -1;
    const frameIndex = stage && frame ? Array.from(stage.children).indexOf(frame) : -1;
    const transport = document.querySelector(".stage__frame--transport");
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      doc: { scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight },
      shell: rect(document.querySelector(".shell")),
      sidebar: rect(document.querySelector(".sidebar")),
      chat: rect(document.querySelector(".chat")),
      stageRow: rect(document.querySelector(".stage-row")),
      stage: stageRect,
      frame: rect(frame),
      frameClass: frame ? frame.className : null,
      bg: rect(bg),
      bgStyle: bgCs ? {
        objectFit: bgCs.objectFit,
        objectPosition: bgCs.objectPosition,
        pointerEvents: bgCs.pointerEvents,
        zIndex: bgCs.zIndex,
        opacity: bgCs.opacity,
      } : null,
      bgImg,
      bgIndex,
      frameIndex,
      tiles: rect(tiles),
      gridRows: tilesCs ? tilesCs.gridTemplateRows : null,
      gridCols: tilesCs ? tilesCs.gridTemplateColumns : null,
      stageClass: stage ? stage.className : null,
      transport: rect(transport),
      controls: rect(document.querySelector(".controls")),
      chatColumnWidth: getComputedStyle(document.documentElement).getPropertyValue("--chat-w").trim(),
      codepanel: rect(document.querySelector(".codepanel")),
      codepanelProject: Boolean(document.querySelector(".codepanel__project")),
      projectValues: [...document.querySelectorAll(".codepanel__project form input")].map((el) => el.value),
      chatMessages: document.querySelectorAll(".chat__msg").length,
      composer: rect(document.querySelector(".chat__composer") || document.querySelector(".chat form")),
    };
  })())`);
  return JSON.parse(json);
}

/**
 * Effective visible fraction of the image as drawn by object-fit, plus
 * whether the drawn image covers the element box. For the 4-crow backdrop
 * the desired state is: fills the stage inner box AND all 4 rows visible
 * (no vertical crop).
 */
function backdropCoverage(metrics) {
  const m = metrics;
  if (!m.bg || !m.bgImg || !m.bgImg.naturalWidth || !m.bgImg.naturalHeight) {
    return { ok: false, reason: "backdrop image missing or not loaded" };
  }
  const rw = m.bg.width;
  const rh = m.bg.height;
  const nw = m.bgImg.naturalWidth;
  const nh = m.bgImg.naturalHeight;
  if (rw <= 0 || rh <= 0) return { ok: false, reason: "backdrop has zero size" };
  const sx = rw / nw;
  const sy = rh / nh;
  const fit = m.bgStyle?.objectFit || "fill";
  let drawnW;
  let drawnH;
  if (fit === "cover") {
    const s = Math.max(sx, sy);
    drawnW = nw * s;
    drawnH = nh * s;
  } else if (fit === "contain") {
    const s = Math.min(sx, sy);
    drawnW = nw * s;
    drawnH = nh * s;
  } else if (fit === "none") {
    drawnW = nw;
    drawnH = nh;
  } else if (fit === "scale-down") {
    const s = Math.min(1, sx, sy);
    drawnW = nw * s;
    drawnH = nh * s;
  } else {
    drawnW = rw;
    drawnH = rh;
  }
  const visibleW = Math.min(rw, drawnW) / drawnW;
  const visibleH = Math.min(rh, drawnH) / drawnH;
  const fills = drawnW >= rw - 1 && drawnH >= rh - 1;
  const rows = 4;
  return {
    ok: true,
    fit,
    fills,
    visibleW,
    visibleH,
    visibleRows: rows * Math.min(visibleW, visibleH),
    visibleRowsV: rows * visibleH,
    visibleCols: visibleW,
  };
}

function parseGridRows(value) {
  if (typeof value !== "string" || !value.trim()) return [];
  // computed grid-template-rows looks like "190px 190px 190px 190px"
  const parts = value.trim().split(/\s+/);
  return parts.map((p) => Number.parseFloat(p)).filter((n) => Number.isFinite(n));
}

function near(a, b, tol = 1.5) {
  return Math.abs(a - b) <= tol;
}

/* ------------------------------------------------------------------ */
/* Scenarios                                                           */
/* ------------------------------------------------------------------ */

function seedWithCodeRoom(extra = {}) {
  const channels = [
    { id: "general", name: "General", mode: "video" },
    { id: "voice", name: "Voice", mode: "voice" },
    { id: "afk", name: "AFK", mode: "idle" },
    {
      id: "dev",
      name: "Build Room",
      mode: "code",
      project: {
        repoUrl: "https://github.com/example/sample-app",
        defaultBranch: "main",
        buildCommand: "npm run build",
        outputDir: "dist",
        verifyCommand: "npm test",
        updatedAt: 1760000000000,
      },
    },
  ];
  return seedState({ ...extra, channels });
}

async function scenarioDefs() {
  return [
    {
      id: "stage-stack-1440x900",
      title: "Stage stack: 4-crow backdrop fills stage, all 4 rows visible",
      viewport: { width: 1440, height: 900 },
      seed: seedState({ layout: "stack", lastChannel: "general" }),
      baselineClip: ".stage",
      checks(m) {
        const checks = [];
        const c = backdropCoverage(m);
        checks.push(
          assert(m.stage, "stage rendered", m.stage),
          assert(
            m.frame && m.frame.width > 300 && m.frame.height > 300,
            "VDO stage frame present inside stage",
            m.frame,
          ),
          assert(
            c.ok && c.fills && c.visibleRowsV >= 3.95 && c.visibleCols >= 0.99,
            "backdrop fills stage and shows all 4 crow rows uncropped",
            c,
          ),
          assert(
            m.bg && m.bg.width > 0 && m.bg.height > 0 && m.stage &&
              near(m.bg.x, m.stage.x + 16) &&
              near(m.bg.y, m.stage.y + 16) &&
              near(m.bg.right, m.stage.right - 16) &&
              near(m.bg.bottom, m.stage.bottom - 16),
            "backdrop rect matches stage inset (1rem)",
            { bg: m.bg, stage: m.stage },
          ),
          assert(
            m.bgIndex > m.frameIndex && m.bgStyle?.pointerEvents === "none",
            "backdrop sits over the guest and ignores pointer events",
            { bgIndex: m.bgIndex, frameIndex: m.frameIndex, style: m.bgStyle },
          ),
          assert(
            m.doc.scrollWidth <= m.viewport.width + 1 &&
              m.controls && m.controls.bottom <= m.viewport.height + 1,
            "no horizontal overflow and controls fit in viewport",
            { doc: m.doc, viewport: m.viewport, controls: m.controls },
          ),
          assert(
            m.sidebar && m.chat && m.stage &&
              m.sidebar.right <= m.chat.x + 1 &&
              m.chat.x < m.stage.x,
            "sidebar / chat / stage columns do not overlap",
            { sidebar: m.sidebar, chat: m.chat, stage: m.stage },
          ),
        );
        return checks;
      },
    },
    {
      id: "stage-tiles-1440x900",
      title: "Stage tiles preset: 4 equal slot rows over uncropped crow backdrop",
      viewport: { width: 1440, height: 900 },
      seed: seedState({ layout: "tiles", lastChannel: "general" }),
      baselineClip: ".stage",
      checks(m) {
        const checks = [];
        const c = backdropCoverage(m);
        const rows = parseGridRows(m.gridRows);
        checks.push(
          assert(
            typeof m.stageClass === "string" && m.stageClass.includes("stage--tiles"),
            "stage rendered in tiles mode",
            { stageClass: m.stageClass },
          ),
          assert(
            c.ok && c.fills && c.visibleRowsV >= 3.95 && c.visibleCols >= 0.99,
            "tiles backdrop fills stage and shows all 4 crow rows uncropped",
            c,
          ),
          assert(
            rows.length === 4 && rows.every((r) => near(r, rows[0], 2)),
            "tiles grid has 4 equal row tracks",
            { gridRows: m.gridRows, parsed: rows },
          ),
          assert(
            m.transport && m.transport.width <= 4,
            "transport guest stays hidden offscreen",
            m.transport,
          ),
          assert(
            m.bg && m.tiles &&
              near(m.bg.x, m.tiles.x) &&
              near(m.bg.y, m.tiles.y) &&
              near(m.bg.width, m.tiles.width) &&
              near(m.bg.height, m.tiles.height),
            "tiles grid overlays the backdrop box",
            { bg: m.bg, tiles: m.tiles },
          ),
        );
        return checks;
      },
    },
    {
      id: "stage-stack-1920x1080",
      title: "Stage stack wide viewport keeps 4 crow rows uncropped",
      viewport: { width: 1920, height: 1080 },
      seed: seedState({ layout: "stack", lastChannel: "general" }),
      checks(m) {
        const c = backdropCoverage(m);
        return [
          assert(
            c.ok && c.fills && c.visibleRowsV >= 3.95 && c.visibleCols >= 0.99,
            "wide viewport backdrop fills stage with all 4 rows visible",
            c,
          ),
          assert(
            m.doc.scrollWidth <= m.viewport.width + 1,
            "no horizontal overflow",
            m.doc,
          ),
        ];
      },
    },
    {
      id: "stage-stack-1180x760",
      title: "Stage stack default window keeps 4 crow rows uncropped",
      viewport: { width: 1180, height: 760 },
      seed: seedState({ layout: "stack", lastChannel: "general" }),
      checks(m) {
        const c = backdropCoverage(m);
        return [
          assert(
            c.ok && c.fills && c.visibleRowsV >= 3.95 && c.visibleCols >= 0.99,
            "default window backdrop fills stage with all 4 rows visible",
            c,
          ),
          assert(
            m.doc.scrollWidth <= m.viewport.width + 1 &&
              m.controls && m.controls.bottom <= m.viewport.height + 1,
            "no overflow at default window size",
            { doc: m.doc, controls: m.controls },
          ),
        ];
      },
    },
    {
      id: "code-room-1440x900",
      title: "Build room panel renders project config and keeps layout inside viewport",
      viewport: { width: 1440, height: 900 },
      seed: seedWithCodeRoom({ lastChannel: "dev" }),
      checks(m) {
        return [
          assert(m.codepanel, "code panel rendered", m.codepanel),
          assert(m.codepanelProject, "build room project form present"),
          assert(
            m.projectValues.length === 5 &&
              m.projectValues[0] === "https://github.com/example/sample-app" &&
              m.projectValues[2] === "npm run build" &&
              m.projectValues[3] === "dist",
            "project form reflects saved room config",
            m.projectValues,
          ),
          assert(
            m.codepanel &&
              m.codepanel.x >= m.stageRow.x - 1 &&
              m.codepanel.right <= m.viewport.width + 1,
            "code panel stays inside the stage column",
            { panel: m.codepanel, viewport: m.viewport },
          ),
          assert(
            m.doc.scrollWidth <= m.viewport.width + 1,
            "no horizontal overflow in code room",
            m.doc,
          ),
        ];
      },
    },
    {
      id: "chat-general-1440x900",
      title: "Chat room shows seeded history, composer, and stable column widths",
      viewport: { width: 1440, height: 900 },
      seed: seedState({ layout: "stack", lastChannel: "general" }),
      checks(m) {
        return [
          assert(m.chatMessages >= 2, "seeded chat messages render", {
            count: m.chatMessages,
          }),
          assert(
            m.chat && m.chat.width > 250 && m.chat.width <= 1440 * 0.42 + 1,
            "chat column respects max 42vw bound",
            m.chat,
          ),
          assert(
            m.composer && m.composer.bottom <= m.viewport.height + 1,
            "composer fits within viewport",
            m.composer,
          ),
          assert(
            m.doc.scrollWidth <= m.viewport.width + 1,
            "no horizontal overflow",
            m.doc,
          ),
        ];
      },
    },
  ];
}

/* ------------------------------------------------------------------ */
/* Runner                                                              */
/* ------------------------------------------------------------------ */

async function main() {
  fs.mkdirSync(OPTS.outDir, { recursive: true });
  fs.mkdirSync(BASELINE_DIR, { recursive: true });

  const display = findFreeDisplay();
  const xvfb = await startXvfb(display);
  const home = tempRoot();
  const port = await freePort();
  let app = null;
  let cdp = null;
  let exitCode = 0;
  const report = { startedAt: new Date().toISOString(), scenarios: [] };

  try {
    log(`UI QA: display ${display}, isolated HOME ${home}, CDP ${port}`);
    app = await launchApp({ display, home, port });
    cdp = await connectCdp(app.page.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Log.enable");

    const pageExceptions = [];
    cdp.on("Runtime.exceptionThrown", (params) => {
      const d = params.exceptionDetails;
      pageExceptions.push(
        d.exception?.description || d.text || "uncaught exception",
      );
    });

    // Initial page shows the start screen (no session yet) — just wait
    // for the document before seeding the first scenario.
    await waitForDocument(cdp);

    const scenarios = await scenarioDefs();
    for (const def of scenarios) {
      log(`\n▶ ${def.id} — ${def.title}`);
      pageExceptions.length = 0;
      await applySeedAndReload(cdp, def.seed, def.viewport);
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: def.viewport.width,
        height: def.viewport.height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await sleep(200);
      const metrics = await readStageMetrics(cdp);
      const checks = def.checks(metrics);
      checks.push(
        assert(
          pageExceptions.length === 0,
          "no uncaught page exceptions",
          pageExceptions.slice(0, 3),
        ),
      );

      const fullBuf = await screenshot(cdp);
      const fullPath = path.join(OPTS.outDir, `${def.id}.png`);
      fs.writeFileSync(fullPath, fullBuf);

      let visual = null;
      if (def.baselineClip) {
        const sel = JSON.stringify(def.baselineClip);
        const clip = await cdp.eval(`(() => {
          const el = document.querySelector(${sel});
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        })()`);
        if (clip && clip.width > 0 && clip.height > 0) {
          const stageBuf = await screenshot(cdp, clip);
          const baselinePath = path.join(BASELINE_DIR, `${def.id}.png`);
          const stagePath = path.join(OPTS.outDir, `${def.id}-stage.png`);
          fs.writeFileSync(stagePath, stageBuf);
          if (OPTS.updateBaselines || !fs.existsSync(baselinePath)) {
            fs.writeFileSync(baselinePath, stageBuf);
            visual = {
              ok: true,
              baseline: path.relative(ROOT, baselinePath),
              created: true,
            };
          } else {
            const baselineBuf = fs.readFileSync(baselinePath);
            const diff = diffPngs(baselineBuf, stageBuf);
            const thresholdPct = 0.15;
            const ok = diff.sameSize && diff.diffPct <= thresholdPct;
            visual = {
              ok,
              baseline: path.relative(ROOT, baselinePath),
              diff,
              thresholdPct,
            };
          }
        } else {
          visual = { ok: false, reason: `baseline clip ${def.baselineClip} not found` };
        }
        if (visual) {
          checks.push(
            assert(
              visual.ok,
              "stage screenshot matches baseline",
              visual.created
                ? `baseline created: ${visual.baseline}`
                : visual.reason || {
                    diffPct: Number(visual.diff.diffPct.toFixed(4)),
                    changedPixels: visual.diff.changedPixels,
                    thresholdPct: visual.thresholdPct,
                    baseline: visual.baseline,
                  },
            ),
          );
        }
      }

      const failed = checks.filter((c) => !c.ok);
      for (const check of checks) {
        log(`  ${check.ok ? "✓" : "✗"} ${check.name}`);
        if (!check.ok) {
          log(`      ${JSON.stringify(check.detail)}`);
        }
      }
      log(`  artifacts: ${path.relative(ROOT, fullPath)}`);
      if (failed.length > 0) exitCode = 1;
      report.scenarios.push({
        id: def.id,
        title: def.title,
        ok: failed.length === 0,
        checks,
        artifacts: {
          full: path.relative(ROOT, fullPath),
          ...(def.baselineClip
            ? { stage: path.relative(ROOT, path.join(OPTS.outDir, `${def.id}-stage.png`)) }
            : {}),
        },
      });
    }

    const failedScenarios = report.scenarios.filter((s) => !s.ok);
    report.finishedAt = new Date().toISOString();
    report.ok = failedScenarios.length === 0;
    fs.writeFileSync(
      path.join(OPTS.outDir, "report.json"),
      JSON.stringify(report, null, 2),
    );
    log(
      `\nUI QA ${report.ok ? "PASS" : "FAIL"}: ${report.scenarios.length - failedScenarios.length}/${report.scenarios.length} scenarios passed`,
    );
    log(`Report: ${path.relative(ROOT, path.join(OPTS.outDir, "report.json"))}`);
  } catch (err) {
    exitCode = 1;
    console.error(`\nUI QA error: ${err.message || err}`);
    if (app) {
      const tail = app.logs();
      if (tail) console.error(`Electron log tail:\n${tail.slice(-1500)}`);
    }
  } finally {
    try {
      if (cdp) await cdp.send("Browser.close", {}, 2000).catch(() => {});
    } catch {}
    try {
      cdp?.ws?.close();
    } catch {}
    try {
      if (app?.child && app.child.exitCode === null) app.child.kill("SIGTERM");
    } catch {}
    try {
      if (xvfb && xvfb.exitCode === null) xvfb.kill("SIGTERM");
    } catch {}
    await sleep(250);
    if (!OPTS.keepTemp) {
      try {
        fs.rmSync(home, { recursive: true, force: true });
      } catch {}
    }
  }
  process.exit(exitCode);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
