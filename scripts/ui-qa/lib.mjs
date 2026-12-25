/**
 * Shared helpers for the isolated Electron UI QA pipeline.
 *
 * The runner (`scripts/ui-qa.mjs`) imports scenario modules from
 * `scripts/ui-qa/scenarios/*.mjs`; each scenario gets a context object
 * (`ctx`) exposing CDP, seeding, real mouse/keyboard interaction helpers,
 * artifacts, and visual-baseline checks.
 */
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { minutesToMs, spawnOwned, stopChild } from "./lifecycle.mjs";

export { stopChild };

export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
export const BASELINE_DIR = path.join(ROOT, "scripts", "ui-qa", "baselines");
export const MAIN_PAGE = /\/dist\/index\.html$/;
export const VIEWPORT = { width: 1440, height: 900 };
export const SETTLE_MS = 350;
export const VISUAL_THRESHOLD_PCT = 0.15;

/** CDP ports of the owner's running app: the current one and the older one. */
const OWNER_CDP_PORTS = new Set([9321, 9226]);
const DEFAULT_APP_MINUTES = 60;

/**
 * Port check for helpers that change a running window. There is no default
 * port, and the owner's app is only reachable with an explicit `--live`.
 */
export function requireCdpPort(port, { live = false } = {}) {
  if (port === undefined || port === null || port === "") {
    throw new Error("--port is required (the CDP port of your own test app)");
  }
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`Invalid --port: ${port}`);
  }
  if (OWNER_CDP_PORTS.has(n) && !live) {
    throw new Error(
      `Port ${n} is the owner's live app. Add --live only if the owner asked for it.`,
    );
  }
  return n;
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function assert(condition, name, detail) {
  return {
    ok: Boolean(condition),
    name,
    ...(detail !== undefined ? { detail } : {}),
  };
}

export function near(a, b, tol = 1.5) {
  return Math.abs(a - b) <= tol;
}

/* ------------------------------------------------------------------ */
/* Xvfb + Electron lifecycle                                           */
/* ------------------------------------------------------------------ */

function displayInUse(n) {
  return (
    fs.existsSync(`/tmp/.X11-unix/X${n}`) || fs.existsSync(`/tmp/.X${n}-lock`)
  );
}

/** The process that holds a display, from its lock file. */
function screenOwner(n) {
  try {
    return Number(fs.readFileSync(`/tmp/.X${n}-lock`, "utf8").trim());
  } catch {
    return null; // Not written yet.
  }
}

export function findFreeDisplay() {
  const base = 140 + (process.pid % 30);
  for (let i = 0; i < 50; i++) {
    const n = 140 + ((base - 140 + i) % 50);
    if (!displayInUse(n)) return `:${n}`;
  }
  throw new Error("No free X display number found (140-189)");
}

export function startXvfb(display) {
  return new Promise((resolve, reject) => {
    const child = spawnOwned(
      "Xvfb",
      [display, "-screen", "0", "1920x1080x24", "-nolisten", "tcp"],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    let errors = "";
    child.stderr.on("data", (d) => (errors = `${errors}${d}`.slice(-2000)));
    child.once("error", (err) =>
      reject(
        new Error(
          `Couldn't start Xvfb (${err.code || err.message}). Install xvfb first.`,
        ),
      ),
    );
    const num = display.slice(1);
    const sock = `/tmp/.X11-unix/X${num}`;
    const deadline = Date.now() + 4000;
    const poll = () => {
      if (child.exitCode !== null || child.signalCode !== null) {
        return reject(
          new Error(
            `Xvfb ${display} exited early (${child.exitCode ?? child.signalCode}):\n${errors}`,
          ),
        );
      }
      // A socket of someone else's screen doesn't count: ours is about to stop.
      if (fs.existsSync(sock) && screenOwner(num) === child.pid) return resolve(child);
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

/** Two rigs can pick the same free display at once; the later one moves on. */
export async function startFreeXvfb(tries = 5) {
  for (let left = tries; ; left -= 1) {
    const display = findFreeDisplay();
    try {
      return { display, xvfb: await startXvfb(display) };
    } catch (err) {
      if (left <= 1 || !/already active/.test(String(err))) throw err;
      await sleep(200 + Math.random() * 800);
    }
  }
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

export function tempRoot() {
  const preferred = "/tmp/opencode";
  const base = fs.existsSync(preferred) ? preferred : os.tmpdir();
  return fs.mkdtempSync(path.join(base, "crew-ui-qa-"));
}

const openedLinksFile = (home) => path.join(home, "opened-links.log");

/** Addresses the test app sent to the browser outside it, oldest first. */
export function openedLinks(home) {
  try {
    return fs.readFileSync(openedLinksFile(home), "utf8").trim().split("\n");
  } catch {
    return [];
  }
}

/**
 * Environment for a test Electron. A private display alone is not enough:
 * over the session bus the app would still reach the owner's desktop, such as
 * its global shortcut dialog, keyring and notifications.
 */
export function isolatedEnv({ display, home, extra = {} }) {
  if (!display || !home) throw new Error("isolatedEnv needs display and home");
  const runtimeDir = path.join(home, "runtime");
  fs.mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
  // A link opened outside the app must not start a real browser: note it.
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(
    path.join(bin, "xdg-open"),
    `#!/bin/sh\nprintf '%s\\n' "$1" >> '${openedLinksFile(home)}'\n`,
    { mode: 0o755 },
  );
  const {
    WAYLAND_DISPLAY: _wayland,
    WAYLAND_SOCKET: _socket,
    XAUTHORITY: _xauth,
    SESSION_MANAGER: _session,
    AT_SPI_BUS_ADDRESS: _a11y,
    ...env
  } = process.env;
  return {
    ...env,
    PATH: `${bin}${path.delimiter}${env.PATH ?? ""}`,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_RUNTIME_DIR: runtimeDir,
    XDG_SESSION_TYPE: "x11",
    // Must be set: without an address libdbus may look up the real bus.
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(runtimeDir, "no-bus")}`,
    DISPLAY: display,
    CREW_OZONE: "x11",
    ...extra,
  };
}

/**
 * The real Electron binary. `node_modules/.bin/electron` is a Node wrapper,
 * and killing that wrapper can leave the app itself running.
 */
export function electronBinary() {
  const pkg = path.join(ROOT, "node_modules", "electron");
  if (!fs.existsSync(path.join(pkg, "path.txt"))) {
    // npm no longer downloads Electron; its own installer does (checksummed).
    const installer = path.join(pkg, "install.js");
    if (!fs.existsSync(installer)) {
      throw new Error("Electron not found: run npm install first.");
    }
    execFileSync(process.execPath, [installer], { stdio: "inherit" });
  }
  return createRequire(import.meta.url)("electron");
}

/**
 * Start one isolated app. It is stopped with this script, and at the latest
 * after CREW_QA_MAX_MINUTES (default 60).
 */
export async function launchApp({
  display,
  home,
  port,
  viewport = VIEWPORT,
  extraArgs = [],
  testHook = true,
}) {
  requireCdpPort(port);
  const maxLifetimeMs = minutesToMs(
    process.env.CREW_QA_MAX_MINUTES || DEFAULT_APP_MINUTES,
    "CREW_QA_MAX_MINUTES",
  );
  const electron = electronBinary();
  const args = [
    path.join(ROOT, "electron", "main.cjs"),
    `--width=${viewport.width}`,
    `--height=${viewport.height}`,
    "--disable-gpu",
    "--mute-audio",
    // The windows cover each other on the private display, and Chromium slows
    // down the timers of a covered window.
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    // Never open the real camera or microphone, whatever a scenario clicks.
    "--use-fake-device-for-media-stream",
    // Opt-in renderer test hook for scripted chat injection (isolated QA only).
    ...(testHook ? ["--test-hook"] : []),
    // GitHub's Ubuntu runners can't use the SUID sandbox helper; this is an
    // isolated QA profile only, never the user's app.
    ...(process.platform === "linux" &&
    (process.env.CI || process.env.CREW_QA_NO_SANDBOX === "1")
      ? ["--no-sandbox"]
      : []),
    `--remote-debugging-port=${port}`,
    ...extraArgs,
  ];
  const child = spawnOwned(electron, args, {
    cwd: ROOT,
    maxLifetimeMs,
    env: isolatedEnv({
      display,
      home,
      // Isolated QA profile: native command dialogs cannot be clicked in
      // headless runs. Main requires --test-hook + this flag.
      extra: testHook ? { CREW_QA_AUTO_APPROVE_COMMANDS: "1" } : {},
    }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (d) => (logs += String(d)));
  child.stderr.on("data", (d) => (logs += String(d)));

  const deadline = Date.now() + 20000;
  let page = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Electron exited early (${child.exitCode ?? child.signalCode}):\n${logs.slice(-2000)}`,
      );
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`);
      const targets = await res.json();
      page = targets.find(
        (t) =>
          t.type === "page" &&
          typeof t.url === "string" &&
          MAIN_PAGE.test(t.url),
      );
      if (page) break;
    } catch {
      // CDP not up yet.
    }
    await sleep(150);
  }
  if (!page) {
    await stopChild(child);
    throw new Error(`Timed out waiting for app CDP page:\n${logs.slice(-2000)}`);
  }
  return { child, page, logs: () => logs };
}

/* ------------------------------------------------------------------ */
/* Minimal CDP client                                                  */
/* ------------------------------------------------------------------ */

export class CDP {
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
        if (msg.error)
          entry.reject(new Error(`${entry.method}: ${msg.error.message}`));
        else entry.resolve(msg.result || {});
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) || [])
          fn(msg.params || {});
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

export async function connectCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("CDP WebSocket timeout")),
      5000,
    );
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

export function decodePng(buf) {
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
  if (
    bitDepth !== 8 ||
    interlace !== 0 ||
    (colorType !== 2 && colorType !== 6)
  ) {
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
    const prev =
      y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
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

export function diffPngs(aBuf, bBuf, { channelTolerance = 12 } = {}) {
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
/* Seeding + page readiness                                            */
/* ------------------------------------------------------------------ */

export function seedState(overrides = {}) {
  const now = Date.now();
  const fixedTime = Date.UTC(2026, 0, 15, 18, 30);
  const channels = overrides.channels ?? [
    { id: "general", name: "General", mode: "video" },
    { id: "hangout", name: "Hangout", mode: "video" },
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
  return {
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
    "crew.themeMode.v1": overrides.themeMode ?? "dark",
    "crew.accent.v1": overrides.accent ?? "green",
    "crew.layoutPreset.v1": overrides.layout ?? "stack",
    ...(overrides.mediaPromptUnanswered === true
      ? {}
      : {
          "crew.mediaPrompt.v1": JSON.stringify({
            v: 1,
            answered: true,
            answeredAt: fixedTime,
          }),
        }),
    ...(overrides.onboardingComplete !== false
      ? {
          "crew.onboarding.v1": JSON.stringify({
            [crew.id]: {
              version: 1,
              completedAt: fixedTime,
              ...(overrides.onboardingSkipped ? { skipped: true } : {}),
            },
          }),
        }
      : {}),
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
}

export async function waitForDocument(cdp) {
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

export async function settlePage(cdp) {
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

/** Clear localStorage, write the seed, reload, and wait for `.shell`. */
export async function applySeedAndReload(cdp, seed, viewport = VIEWPORT) {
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
      const seed = ${JSON.stringify(seed || {})};
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
      window.__qaOld = true;
    })()`,
  );
  await cdp.send("Page.reload");
  await settlePage(cdp);
}

/** Clear localStorage, write the seed, reload, wait for document only (no `.shell` requirement). */
export async function applySeedAny(cdp, seed, viewport = VIEWPORT) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "dark" }],
  });
  try {
    await cdp.eval(
      `(() => {
        localStorage.clear();
        const seed = ${JSON.stringify(seed || {})};
        for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
        window.__qaOld = true;
      })()`,
    );
  } catch {
    // fresh context
  }
  await cdp.send("Page.reload");
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    try {
      const ok = await cdp.eval(
        `!window.__qaOld && document.readyState === "complete" && Boolean(document.body)`,
      );
      if (ok) break;
    } catch {
      // navigating
    }
    await sleep(100);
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

/** Reload without clearing localStorage (e.g. back to the start screen with no session). */
export async function reloadPage(cdp, viewport = VIEWPORT) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "dark" }],
  });
  try {
    await cdp.eval(`window.__qaOld = true`);
  } catch {
    // fresh context
  }
  await cdp.send("Page.reload");
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    try {
      const ok = await cdp.eval(
        `!window.__qaOld && document.readyState === "complete" && Boolean(document.body)`,
      );
      if (ok) break;
    } catch {
      // navigating
    }
    await sleep(100);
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

/* ------------------------------------------------------------------ */
/* Stage metrics                                                       */
/* ------------------------------------------------------------------ */

export async function readStageMetrics(cdp) {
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

export function backdropCoverage(metrics) {
  const m = metrics;
  if (!m.bg || !m.bgImg || !m.bgImg.naturalWidth || !m.bgImg.naturalHeight) {
    return { ok: false, reason: "backdrop image missing or not loaded" };
  }
  const rw = m.bg.width;
  const rh = m.bg.height;
  const nw = m.bgImg.naturalWidth;
  const nh = m.bgImg.naturalHeight;
  if (rw <= 0 || rh <= 0)
    return { ok: false, reason: "backdrop has zero size" };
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

export function parseGridRows(value) {
  if (typeof value !== "string" || !value.trim()) return [];
  const parts = value.trim().split(/\s+/);
  return parts.map((p) => Number.parseFloat(p)).filter((n) => Number.isFinite(n));
}

/* ------------------------------------------------------------------ */
/* Interaction helpers (real CDP input + React-friendly fill)         */
/* ------------------------------------------------------------------ */

export async function waitFor(cdp, predicateExpression, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const ok = await cdp.eval(`Boolean(${predicateExpression})`);
      if (ok) return true;
    } catch {
      // page navigating or node gone
    }
    await sleep(100);
  }
  return false;
}

export async function waitForSelector(cdp, selector, timeoutMs = 6000) {
  const sel = JSON.stringify(selector);
  return waitFor(cdp, `document.querySelector(${sel})`, timeoutMs);
}

export async function elementRect(cdp, selector, index = 0) {
  const sel = JSON.stringify(selector);
  const json = await cdp.eval(`JSON.stringify((() => {
    const els = [...document.querySelectorAll(${sel})];
    const el = els[${index}];
    if (!el) return null;
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const r = el.getBoundingClientRect();
    return {
      x: r.x, y: r.y, width: r.width, height: r.height,
      disabled: Boolean(el.disabled),
      text: (el.textContent || "").trim().slice(0, 200),
      visible: r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden" && getComputedStyle(el).display !== "none",
    };
  })())`);
  return json ? JSON.parse(json) : null;
}

export async function clickElement(cdp, selector, index = 0) {
  const sel = JSON.stringify(selector);
  const info = JSON.parse(
    await cdp.eval(`(() => {
      const els = [...document.querySelectorAll(${sel})];
      const el = els[${index}];
      if (!el) return JSON.stringify(null);
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const r = el.getBoundingClientRect();
      return JSON.stringify({
        x: r.x + r.width / 2,
        y: r.y + r.height / 2,
        width: r.width,
        height: r.height,
        disabled: Boolean(el.disabled),
      });
    })()`),
  );
  if (!info) throw new Error(`click: selector not found: ${selector}[${index}]`);
  if (info.disabled) throw new Error(`click: element disabled: ${selector}[${index}]`);
  if (info.width <= 0 || info.height <= 0) {
    throw new Error(`click: element not visible: ${selector}[${index}]`);
  }
  await sleep(60);
  // Recompute center after scroll settle.
  const fresh = JSON.parse(
    await cdp.eval(`(() => {
      const el = [...document.querySelectorAll(${sel})][${index}];
      const r = el.getBoundingClientRect();
      return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
    })()`),
  );
  const base = {
    x: fresh.x,
    y: fresh.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  };
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: base.x, y: base.y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...base });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...base, buttons: 0 });
  await sleep(120);
}

export async function clickByText(cdp, selector, text, { exact = false } = {}) {
  const sel = JSON.stringify(selector);
  const txt = JSON.stringify(String(text));
  const index = await cdp.eval(`(() => {
    const els = [...document.querySelectorAll(${sel})];
    const want = ${txt};
    const exact = ${exact ? "true" : "false"};
    return els.findIndex((el) => {
      const t = (el.textContent || "").replace(/\\s+/g, " ").trim();
      return exact ? t === want : t.includes(want);
    });
  })()`);
  if (typeof index !== "number" || index < 0) {
    throw new Error(`clickByText: no ${selector} matching "${text}"`);
  }
  await clickElement(cdp, selector, index);
  return index;
}

export async function fillInput(cdp, selector, value, index = 0) {
  const sel = JSON.stringify(selector);
  const jsonVal = JSON.stringify(String(value));
  const ok = await cdp.eval(`(() => {
    const el = [...document.querySelectorAll(${sel})][${index}];
    if (!el) return false;
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    el.focus();
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype
      : el.tagName === "SELECT" ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    setter.call(el, ${jsonVal});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  if (!ok) throw new Error(`fill: selector not found: ${selector}`);
  await sleep(80);
}

export async function selectOption(cdp, selector, value, index = 0) {
  await fillInput(cdp, selector, value, index);
}

export async function pressKey(cdp, key) {
  const map = {
    Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
    Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
    Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  };
  const info = map[key] || { key, code: key, windowsVirtualKeyCode: 0 };
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    ...info,
  });
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    ...info,
  });
  await sleep(100);
}

/** Inject a chat message as the current user via the app's test hook. */
export async function injectChat(cdp, text) {
  const json = await cdp.eval(`JSON.stringify((() => {
    const hook = window.__crewTest;
    if (!hook || typeof hook.injectChat !== "function") {
      return { ok: false, reason: "test hook unavailable" };
    }
    const result = hook.injectChat(${JSON.stringify(String(text))});
    if (result && typeof result === "object") {
      return {
        ok: Boolean(result.ok),
        channelId: result.channelId ?? null,
        reason: result.reason,
      };
    }
    return { ok: Boolean(result), channelId: hook.activeChannelId ? hook.activeChannelId() : null };
  })())`);
  return json ? JSON.parse(json) : { ok: false, reason: "no response" };
}

export async function readStorage(cdp, key) {
  const raw = await cdp.eval(
    `localStorage.getItem(${JSON.stringify(key)})`,
  );
  if (raw === null || raw === undefined) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export async function screenshot(cdp, clip) {
  const params = { format: "png" };
  if (clip) {
    params.clip = {
      x: clip.x,
      y: clip.y,
      width: clip.width,
      height: clip.height,
      scale: 1,
    };
  }
  const res = await cdp.send("Page.captureScreenshot", params, 15000);
  return Buffer.from(res.data, "base64");
}

export async function captureFull(cdp) {
  return screenshot(cdp);
}

export async function captureElement(cdp, selector) {
  const sel = JSON.stringify(selector);
  const clipJson = await cdp.eval(`JSON.stringify((() => {
    const el = document.querySelector(${sel});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })())`);
  if (!clipJson || clipJson === "null") return null;
  const clip = JSON.parse(clipJson);
  const buf = await screenshot(cdp, clip);
  return { buf, clip };
}

/**
 * Capture an element screenshot and compare/create its baseline.
 * Strict mode (CI or --strict-baselines) fails when a baseline is missing.
 */
export async function compareBaseline(ctx, id, selector, checkName, options = {}) {
  const shot = await captureElement(ctx.cdp, selector);
  if (!shot) {
    return assert(false, checkName || `screenshot matches baseline (${id})`, {
      reason: `element not found/visible: ${selector}`,
    });
  }
  const stagePath = path.join(ctx.outDir, `${id}-stage.png`);
  fs.writeFileSync(stagePath, shot.buf);
  ctx._artifacts.push(path.relative(ROOT, stagePath));
  const baselinePath = path.join(BASELINE_DIR, `${id}.png`);
  const relBaseline = path.relative(ROOT, baselinePath);
  const strict = ctx.opts.strictBaselines || process.env.CI === "true";
  if (ctx.opts.updateBaselines) {
    fs.writeFileSync(baselinePath, shot.buf);
    return assert(true, checkName || "stage screenshot matches baseline", `baseline updated: ${relBaseline}`);
  }
  if (!fs.existsSync(baselinePath)) {
    if (strict) {
      return assert(
        false,
        checkName || "stage screenshot matches baseline",
        `missing baseline ${relBaseline} — run npm run qa:ui:update`,
      );
    }
    fs.writeFileSync(baselinePath, shot.buf);
    return assert(true, checkName || "stage screenshot matches baseline", `baseline created: ${relBaseline}`);
  }
  const baselineBuf = fs.readFileSync(baselinePath);
  const diff = diffPngs(baselineBuf, shot.buf);
  const thresholdPct =
    typeof options?.thresholdPct === "number" && options.thresholdPct > 0
      ? options.thresholdPct
      : VISUAL_THRESHOLD_PCT;
  const ok = diff.sameSize && diff.diffPct <= thresholdPct;
  return assert(ok, checkName || "stage screenshot matches baseline", {
    diffPct: Number(diff.diffPct.toFixed(4)),
    changedPixels: diff.changedPixels,
    thresholdPct,
    baseline: relBaseline,
    ...(diff.sameSize ? {} : { reason: diff.detail }),
  });
}
