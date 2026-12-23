#!/usr/bin/env node
/**
 * Read-only Electron UI smoke probe over Chrome DevTools Protocol (CDP).
 *
 * Usage:
 *   node scripts/ui-smoke.mjs --port 93xx
 *   npm run smoke:ui -- --port 93xx
 *
 * --port is REQUIRED on purpose: there is no default, so the probe can never
 * accidentally attach to a live/owner production window. Point it only at a
 * renderer whose CDP port you intentionally started.
 *
 * Safety:
 *   - Only calls read-only CDP methods (Target list, Runtime.enable,
 *     Log.enable, Runtime.evaluate reading DOM/location).
 *   - Never clicks, types, focuses, navigates, reloads, or sends input.
 *   - Never prints raw URLs (VDO iframe srcs and app/invite links can carry
 *     room/password/invite-hash params): printed URLs are origin+pathname
 *     only, and URL-like text in logged errors is redacted too. Iframe
 *     checks report only lengths, labels/groups, hashes, and presence flags.
 *
 * Output:
 *   JSON summary on stdout. Exit 0 when the main app page loads `.shell`,
 *   non-zero otherwise (or on missing/invalid --port, connection failure).
 */
import crypto from "node:crypto";

const USAGE = "Usage: node scripts/ui-smoke.mjs --port <cdp-port>";
const LISTEN_MS = 1000;

function parsePort(argv) {
  let port;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--port") {
      port = argv[i + 1];
      i++;
    } else if (arg.startsWith("--port=")) {
      port = arg.slice("--port=".length);
    } else if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}\n${USAGE}`);
    }
  }
  if (port === undefined || port === "") {
    throw new Error(`Missing required --port\n${USAGE}`);
  }
  if (!/^\d+$/.test(port)) {
    throw new Error(`Invalid --port value: ${port}\n${USAGE}`);
  }
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`Port out of range: ${port}\n${USAGE}`);
  }
  return n;
}

/** Strip query/hash (and userinfo) from a URL before printing it. */
function redactUrl(raw) {
  if (typeof raw !== "string" || raw === "") return raw ?? null;
  try {
    const u = new URL(raw);
    const base =
      u.origin && u.origin !== "null"
        ? u.origin
        : u.protocol === "file:"
          ? "file://"
          : `${u.protocol}//`;
    return `${base}${u.pathname}`;
  } catch {
    return "[invalid-url]";
  }
}

const URL_LIKE_PATTERN = /\b(?:https?|file|wss?):\/\/[^\s"'`<>()[\]{}]+/gi;

/** Redact URL-like substrings in logged error text. */
function redactText(text) {
  return String(text ?? "").replace(URL_LIKE_PATTERN, (match) => {
    const trailing = match.match(/[.,;:!?]+$/)?.[0] || "";
    const core = trailing ? match.slice(0, -trailing.length) : match;
    return `${redactUrl(core)}${trailing}`;
  });
}

function isVdoUrl(raw) {
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host === "vdo.ninja" || host.endsWith(".vdo.ninja");
  } catch {
    return false;
  }
}

/**
 * Score page targets for main-app selection. Higher is better;
 * -1 excludes. Prefer dist/index.html, then any index.html, then a local
 * app/dev-server page. VDO-origin iframes and screen pop-out windows carry
 * secret-bearing URLs (or are just viewers), never the main app page.
 */
function mainPageScore(raw) {
  if (typeof raw !== "string" || raw === "") return -1;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return -1;
  }
  if (isVdoUrl(raw)) return -1;
  if (/^devtools:/i.test(raw) || /^chrome-extension:/i.test(raw)) return -1;
  if (
    /\/stage\.html$/i.test(u.pathname) ||
    /\/screen(?:-window)?\.html$/i.test(u.pathname)
  ) {
    return -1;
  }
  if (u.protocol === "file:") {
    if (/\/dist\/index\.html$/i.test(u.pathname)) return 100;
    if (/\/index\.html$/i.test(u.pathname)) return 90;
    return 20;
  }
  if (u.protocol === "http:" || u.protocol === "https:") {
    const host = u.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") {
      return 80;
    }
    return 30;
  }
  return 10;
}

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
        if (msg.error) {
          entry.reject(new Error(`${entry.method}: ${msg.error.message || "CDP error"}`));
        } else {
          entry.resolve(msg.result);
        }
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) || []) fn(msg.params || {});
      }
    });
    ws.addEventListener("close", () => {
      for (const entry of this.pending.values()) {
        entry.reject(new Error(`CDP socket closed during ${entry.method}`));
      }
      this.pending.clear();
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 5000);
      this.pending.set(id, {
        method,
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

function openWebSocket(url) {
  return new Promise((resolve, reject) => {
    if (typeof WebSocket === "undefined") {
      reject(new Error("Global WebSocket is unavailable (requires Node 22+)"));
      return;
    }
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {}
      reject(new Error("WebSocket open timeout"));
    }, 5000);
    ws.addEventListener(
      "open",
      () => {
        clearTimeout(timer);
        resolve(ws);
      },
      { once: true },
    );
    ws.addEventListener(
      "error",
      () => {
        clearTimeout(timer);
        reject(new Error(`Could not connect to CDP WebSocket: ${redactUrl(url)}`));
      },
      { once: true },
    );
  });
}

async function evaluate(cdp, expression) {
  const res = await cdp.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: false,
  });
  if (res.exceptionDetails) {
    const text =
      res.exceptionDetails.exception?.description ||
      res.exceptionDetails.text ||
      "evaluation exception";
    throw new Error(`Runtime.evaluate failed: ${text}`);
  }
  return res.result?.value;
}

const READ_EXPRESSION = `(() => {
  const text = (el) => (el ? (el.textContent || "").replace(/\\s+/g, " ").trim() : null);
  const attr = (el, name) => (el ? el.getAttribute(name) : null);

  const screenShareFrame = document.querySelector("iframe.screen-share-frame");
  let screenShare = { present: Boolean(screenShareFrame) };
  if (screenShareFrame) {
    const src = screenShareFrame.getAttribute("src") || "";
    let label = null;
    let group = null;
    try {
      const url = new URL(src, location.href);
      label = url.searchParams.get("label");
      group = url.searchParams.get("group");
    } catch {}
    screenShare = {
      present: true,
      title: attr(screenShareFrame, "title"),
      ariaLabel: attr(screenShareFrame, "aria-label"),
      label,
      group,
      srcLength: src.length,
      className: screenShareFrame.className,
    };
  }

  const preview = document.querySelector(".chat__screenshare");
  const previewTitle = preview ? text(preview.querySelector(".chat__screenshare-title")) : null;
  const previewIframe = preview ? preview.querySelector("iframe.chat__screenshare-frame") : null;
  const previewUrl = previewIframe ? (previewIframe.getAttribute("src") || "") : "";
  let previewStreamId = null;
  try {
    previewStreamId = previewUrl ? new URL(previewUrl, location.href).searchParams.get("view") || new URL(previewUrl, location.href).searchParams.get("streamID") : null;
  } catch {}

  const chatMessages = document.querySelector(".chat__messages");
  const chatTitleEl = document.querySelector(".chat__title");
  const controlButtons = Array.from(document.querySelectorAll(".controls__actions button"));

  const stageFrame = document.querySelector("iframe.stage__frame") || document.querySelector("iframe[title^='VDO.Ninja']");
  const stageSrc = stageFrame ? (stageFrame.getAttribute("src") || "") : null;
  let stageQuery = null;
  if (stageSrc) {
    try {
      const u = new URL(stageSrc, location.href);
      stageQuery = {
        hasScreenshare: u.searchParams.has("screenshare"),
        hasPush: u.searchParams.has("push"),
        hasWebcam: u.searchParams.has("webcam"),
        hasVideodevice: u.searchParams.has("videodevice"),
        hasAudiodevice: u.searchParams.has("audiodevice"),
        hasBase64css: u.searchParams.has("base64css"),
      };
    } catch {}
  }

  return {
    url: location.href,
    title: document.title,
    shellPresent: Boolean(document.querySelector(".shell")),
    readyState: document.readyState,
    chat: {
      panelPresent: Boolean(document.querySelector(".chat")),
      title: chatTitleEl ? text(chatTitleEl) : null,
      messagesContainerPresent: Boolean(chatMessages),
      rowCount: chatMessages ? chatMessages.querySelectorAll(".chat__msg").length : 0,
      emptyState: chatMessages ? text(chatMessages.querySelector(".chat__empty")) : null,
    },
    controls: {
      barPresent: Boolean(document.querySelector(".controls")),
      actionsPresent: Boolean(document.querySelector(".controls__actions")),
      buttons: controlButtons.map((b) => {
        const label = attr(b, "aria-label") || text(b) || attr(b, "title") || "";
        return {
          label,
          ariaPressed: attr(b, "aria-pressed"),
          disabled: b.disabled,
          title: attr(b, "title"),
        };
      }),
      labels: controlButtons.map((b) => attr(b, "aria-label") || text(b) || ""),
    },
    screenShare,
    chatScreenSharePreview: {
      present: Boolean(preview),
      title: previewTitle,
      iframePresent: Boolean(previewIframe),
      iframeTitle: attr(previewIframe, "title"),
      srcLength: previewUrl.length,
      streamId: previewStreamId,
    },
    stage: {
      iframePresent: Boolean(stageFrame),
      iframeTitle: attr(stageFrame, "title"),
      iframeClassName: stageFrame ? stageFrame.className : null,
      srcLength: stageSrc ? stageSrc.length : 0,
      query: stageQuery,
      noticesPresent: Boolean(document.querySelector(".stage__notices")),
      shellNoticesPresent: Boolean(document.querySelector(".shell__notices")),
    },
    _stageSrc: stageSrc,
  };
})()`;

function sha256Short(str) {
  if (!str) return null;
  return crypto.createHash("sha256").update(str).digest("hex").slice(0, 16);
}

function formatErrors(exceptionEvents, logEvents) {
  const out = [];
  for (const e of exceptionEvents) {
    const d = e.exceptionDetails || {};
    out.push({
      source: "Runtime.exceptionThrown",
      text: redactText(
        d.exception?.description ||
          d.text ||
          "uncaught exception",
      ),
    });
  }
  for (const e of logEvents) {
    const entry = e.entry || {};
    if (entry.level !== "error") continue;
    out.push({
      source: "Log.entryAdded",
      text: redactText(entry.text || "log error"),
    });
  }
  return out;
}

async function main() {
  const port = parsePort(process.argv.slice(2));
  const base = `http://127.0.0.1:${port}`;
  let targets;
  try {
    const res = await fetch(`${base}/json/list`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    targets = await res.json();
  } catch (err) {
    throw new Error(`Failed to fetch ${base}/json/list: ${err.message}`);
  }
  if (!Array.isArray(targets)) throw new Error("Unexpected /json/list response");

  const pages = targets
    .map((t, index) => ({
      t,
      index,
      score: t && t.type === "page" ? mainPageScore(t.url) : -1,
    }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  if (pages.length === 0) {
    const summary = targets
      .map((t) => `${t?.type ?? "?"}:${t?.url ? redactUrl(t.url) : "(no url)"}`)
      .join(", ");
    throw new Error(
      `No main app page target found on port ${port} (targets: ${summary || "none"})`,
    );
  }
  const target = pages[0].t;
  if (!target.webSocketDebuggerUrl) {
    throw new Error("Main page target has no webSocketDebuggerUrl");
  }

  const ws = await openWebSocket(target.webSocketDebuggerUrl);
  const cdp = new CDP(ws);
  const exceptionEvents = [];
  const logEvents = [];
  cdp.on("Runtime.exceptionThrown", (p) => exceptionEvents.push(p));
  cdp.on("Log.entryAdded", (p) => logEvents.push(p));

  try {
    await cdp.send("Runtime.enable");
    await cdp.send("Log.enable");

    const first = await evaluate(cdp, READ_EXPRESSION);
    await new Promise((resolve) => setTimeout(resolve, LISTEN_MS));
    const second = await evaluate(cdp, READ_EXPRESSION);

    const stageSrc = first._stageSrc || null;
    const stageSrc2 = second._stageSrc || null;
    delete first._stageSrc;
    delete second._stageSrc;

    first.stage.srcHash = sha256Short(stageSrc);
    first.stage.stable = stageSrc === stageSrc2;
    first.stage.lengthChangedDuringListen =
      second.stage.srcLength !== first.stage.srcLength;

    const result = {
      ok: Boolean(first.shellPresent),
      port,
      target: {
        title: target.title ?? null,
        url: target.url ? redactUrl(target.url) : null,
        type: target.type ?? null,
      },
      checks: { ...first, url: first.url ? redactUrl(first.url) : null },
      stageStability: {
        listenMs: LISTEN_MS,
        stable: first.stage.stable,
        firstSrcLength: first.stage.srcLength,
        secondSrcLength: second.stage.srcLength,
        firstHash: first.stage.srcHash,
        secondHash: sha256Short(stageSrc2),
      },
      jsErrors: {
        listenMs: LISTEN_MS,
        count: formatErrors(exceptionEvents, logEvents).length,
        errors: formatErrors(exceptionEvents, logEvents),
      },
    };
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } finally {
    try {
      ws.close();
    } catch {}
  }
}

main().catch((err) => {
  console.error(redactText(String(err.message || err)));
  process.exit(1);
});
