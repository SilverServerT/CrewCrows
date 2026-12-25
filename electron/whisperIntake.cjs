/**
 * Owner-only LAN whisper intake for Crew.
 *
 * External agents (e.g. the OpenCode CLI on Home Assistant) POST a short
 * text whisper to the main PC; the Electron main process validates a device
 * token and queues the job for the renderer, which synthesizes and plays it
 * locally via the owner's ElevenLabs speech connection (or publishes it to
 * the VDO voice room when `public: true`). No PC2/bridge/audio rendering
 * here; no secrets or whisper text are logged.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const CONFIG_FILE = "whisper-intake.json";
const DEFAULT_PORT = 8900;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_IMAGE_BODY_BYTES = 512 * 1024;
const MAX_IMAGE_DATAURL_LENGTH = 400_000;
const MAX_IMAGE_NAME_LENGTH = 200;
const MAX_IMAGE_PROMPT_LENGTH = 600;
const MAX_IMAGE_MODEL_LENGTH = 120;
const IMAGE_DATA_URL_RE =
  /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_TEXT_LENGTH = 2500;
const MAX_SENDER_LENGTH = 80;
const MAX_CHANNEL_ID_LENGTH = 64;
const MAX_PENDING = 20;
const JOB_TTL_MS = 10 * 60 * 1000;
const CHANNEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

function hashToken(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest();
}

function tokenMatches(provided, expected) {
  if (
    typeof provided !== "string" ||
    !provided.trim() ||
    typeof expected !== "string" ||
    !expected
  ) {
    return false;
  }
  const a = hashToken(provided.trim());
  const b = hashToken(expected);
  return crypto.timingSafeEqual(a, b);
}

function validPort(value) {
  const n = typeof value === "string" ? Number(value.trim()) : Number(value);
  return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : null;
}

function newToken() {
  return crypto.randomBytes(24).toString("hex");
}

function writeJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const chunks = [];
    req.on("data", (chunk) => {
      if (tooLarge || settled) return;
      size += chunk.length;
      if (size > MAX_IMAGE_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      if (tooLarge) {
        const err = new Error("too_large");
        err.code = "too_large";
        reject(err);
        return;
      }
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("aborted", () => fail(new Error("aborted")));
    req.on("error", (err) => fail(err));
    req.on("close", () => {
      if (!req.complete) fail(new Error("aborted"));
    });
  });
}

function requestToken(req) {
  const header = req.headers["x-whisper-token"];
  if (typeof header === "string" && header.trim()) return header.trim();
  const auth = req.headers.authorization;
  if (typeof auth === "string") {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match && match[1]) return match[1].trim();
  }
  return "";
}

function lanUrls(port) {
  const out = [];
  const interfaces = os.networkInterfaces();
  for (const infos of Object.values(interfaces)) {
    for (const info of infos || []) {
      if (info && info.family === "IPv4" && !info.internal && info.address) {
        out.push(`http://${info.address}:${port}/whisper`);
      }
    }
  }
  return out;
}

function createWhisperIntake(options = {}) {
  const userDataDir = String(options.userDataDir || "");
  if (!userDataDir) throw new Error("userDataDir is required");
  if (typeof options.sendToRenderer !== "function") {
    throw new Error("sendToRenderer is required");
  }
  const sendToRenderer = options.sendToRenderer;
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const configPath = path.join(userDataDir, CONFIG_FILE);
  const pending = new Map();
  let server = null;
  let listenError = "";

  function saveConfig(cfg) {
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
      const tmp = `${configPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(cfg), { mode: 0o600 });
      try {
        fs.chmodSync(tmp, 0o600);
      } catch {
        // Best-effort permissions on filesystems without chmod.
      }
      fs.renameSync(tmp, configPath);
    } catch {
      // Persistence is best-effort; the running config still applies.
    }
  }

  function loadOrCreate() {
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
    } catch {
      raw = null;
    }
    const port = validPort(raw && raw.port) || DEFAULT_PORT;
    const token =
      raw &&
      typeof raw.token === "string" &&
      /^[a-f0-9]{32,128}$/.test(raw.token)
        ? raw.token
        : newToken();
    const enabled = Boolean(raw && raw.enabled === true);
    const cfg = { enabled, port, token };
    if (
      !raw ||
      raw.enabled !== enabled ||
      raw.port !== port ||
      raw.token !== token
    ) {
      saveConfig(cfg);
    }
    return cfg;
  }

  let config = loadOrCreate();

  function status() {
    return {
      ok: true,
      enabled: config.enabled,
      port: config.port,
      token: config.token,
      listening: Boolean(server && server.listening),
      lanUrls: lanUrls(config.port),
      ...(listenError ? { error: listenError } : {}),
    };
  }

  function cleanupExpired() {
    const cutoff = now() - JOB_TTL_MS;
    for (const [id, job] of pending) {
      if (!job || job.ts < cutoff) pending.delete(id);
    }
  }

  function makeHandler() {
    return (req, res) => {
      const run = async () => {
        let parsed;
        try {
          parsed = new URL(req.url || "/", "http://localhost");
        } catch {
          writeJson(res, 400, { ok: false, error: "bad request" });
          return;
        }
        const token = requestToken(req);
        const authed = tokenMatches(token, config.token);
        if (parsed.pathname === "/whisper/health") {
          if (req.method !== "GET") {
            writeJson(res, 405, { ok: false, error: "method not allowed" });
            return;
          }
          if (!authed) {
            writeJson(res, 401, { ok: false, error: "unauthorized" });
            return;
          }
          writeJson(res, 200, {
            ok: true,
            service: "crew-whisper",
            listening: Boolean(server && server.listening),
          });
          return;
        }
        if (parsed.pathname !== "/whisper") {
          writeJson(res, 404, { ok: false, error: "not found" });
          return;
        }
        if (req.method !== "POST") {
          writeJson(res, 405, { ok: false, error: "method not allowed" });
          return;
        }
        if (!authed) {
          writeJson(res, 401, { ok: false, error: "unauthorized" });
          return;
        }
        let bodyText = "";
        try {
          bodyText = await readBody(req);
        } catch (err) {
          if (err && err.code === "too_large") {
            writeJson(res, 413, { ok: false, error: "body too large" });
          } else {
            writeJson(res, 400, { ok: false, error: "bad request" });
          }
          return;
        }
        let body;
        try {
          body = JSON.parse(bodyText || "{}");
        } catch {
          writeJson(res, 400, { ok: false, error: "invalid JSON" });
          return;
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          writeJson(res, 400, { ok: false, error: "invalid body" });
          return;
        }
        const text =
          typeof body.text === "string" ? body.text.trim() : "";
        if (text.length > MAX_TEXT_LENGTH) {
          writeJson(res, 400, {
            ok: false,
            error: `text too long (max ${MAX_TEXT_LENGTH})`,
          });
          return;
        }
        let image = "";
        if (body.image !== undefined) {
          if (
            typeof body.image !== "string" ||
            body.image.trim().length < 16 ||
            body.image.trim().length > MAX_IMAGE_DATAURL_LENGTH ||
            !IMAGE_DATA_URL_RE.test(body.image.trim())
          ) {
            writeJson(res, 400, { ok: false, error: "invalid image" });
            return;
          }
          image = body.image.trim();
        }
        let imageName;
        if (body.imageName !== undefined && body.imageName !== null) {
          if (typeof body.imageName !== "string") {
            writeJson(res, 400, { ok: false, error: "invalid imageName" });
            return;
          }
          const cleanedName = body.imageName.trim();
          if (cleanedName.length > MAX_IMAGE_NAME_LENGTH) {
            writeJson(res, 400, { ok: false, error: "invalid imageName" });
            return;
          }
          if (cleanedName && image) imageName = cleanedName;
        }
        // Labels next to a picture: too long is cut, anything else is left out.
        const label = (value, max) =>
          image && typeof value === "string" ? value.trim().slice(0, max) : "";
        const prompt = label(body.prompt, MAX_IMAGE_PROMPT_LENGTH);
        const model = label(body.model, MAX_IMAGE_MODEL_LENGTH);
        if (!text && !image) {
          writeJson(res, 400, { ok: false, error: "text or image required" });
          return;
        }
        if (body.public !== undefined && typeof body.public !== "boolean") {
          writeJson(res, 400, { ok: false, error: "public must be boolean" });
          return;
        }
        // Keep the legacy 16 KB body cap for text-only payloads.
        if (!image && Buffer.byteLength(bodyText, "utf8") > MAX_BODY_BYTES) {
          writeJson(res, 413, { ok: false, error: "body too large" });
          return;
        }
        let channelId;
        if (body.channelId !== undefined) {
          if (
            typeof body.channelId !== "string" ||
            !body.channelId.trim() ||
            body.channelId.trim().length > MAX_CHANNEL_ID_LENGTH ||
            !CHANNEL_ID_RE.test(body.channelId.trim())
          ) {
            writeJson(res, 400, { ok: false, error: "invalid channelId" });
            return;
          }
          channelId = body.channelId.trim();
        }
        const sender =
          typeof body.sender === "string"
            ? body.sender.trim().slice(0, MAX_SENDER_LENGTH)
            : "";
        cleanupExpired();
        if (pending.size >= MAX_PENDING) {
          writeJson(res, 429, { ok: false, error: "queue full" });
          return;
        }
        const job = {
          id: `w-${crypto.randomUUID()}`,
          text,
          public: body.public === true,
          ...(image ? { image } : {}),
          ...(imageName ? { imageName } : {}),
          ...(prompt ? { prompt } : {}),
          ...(model ? { model } : {}),
          ...(sender ? { sender } : {}),
          ...(channelId ? { channelId } : {}),
          ts: now(),
        };
        pending.set(job.id, job);
        try {
          sendToRenderer(job);
        } catch {
          // Renderer may be closed/loading; it fetches pending on mount.
        }
        writeJson(res, 200, { ok: true, id: job.id });
      };
      void run().catch(() => {
        try {
          if (!res.headersSent) {
            writeJson(res, 500, { ok: false, error: "internal error" });
          } else {
            res.end();
          }
        } catch {
          // Connection already closed.
        }
      });
    };
  }

  let restartChain = Promise.resolve();
  function closeServer(old) {
    return new Promise((resolve) => {
      try {
        if (typeof old.closeAllConnections === "function") {
          try { old.closeAllConnections(); } catch { /* best effort */ }
        }
        old.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
  function restart() {
    const run = restartChain.then(doRestart, doRestart);
    restartChain = run.then(() => {}, () => {});
    return run;
  }
  async function doRestart() {
    if (server) {
      const old = server;
      server = null;
      await closeServer(old);
    }
    listenError = "";
    if (!config.enabled) return;
    const next = http.createServer(makeHandler());
    server = next;
    next.requestTimeout = 5000;
    next.headersTimeout = 5000;
    next.keepAliveTimeout = 5000;
    next.on("clientError", (_err, socket) => {
      try {
        socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      } catch {
        // Socket already gone.
      }
    });
    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      next.once("error", (err) => {
        if (err && err.code === "EADDRINUSE") {
          listenError = `Port ${config.port} is already in use.`;
        } else {
          listenError = "Couldn't start the whisper intake server.";
        }
        if (server === next) server = null;
        try {
          next.close();
        } catch {
          // Already closed.
        }
        done();
      });
      next.listen(config.port, "0.0.0.0", () => {
        done();
      });
    });
  }

  return {
    async start() {
      await restart();
      return status();
    },
    async stop() {
      if (server) {
        const old = server;
        server = null;
        await closeServer(old);
      }
      listenError = "";
      return status();
    },
    getConfig() {
      return status();
    },
    async setConfig(next) {
      const port = validPort(next && next.port);
      if (!port) {
        return { ok: false, error: "Port must be 1024-65535." };
      }
      if (typeof next.enabled !== "boolean") {
        return { ok: false, error: "Enabled must be boolean." };
      }
      const previous = config;
      config = { ...config, enabled: next.enabled, port };
      saveConfig(config);
      await restart();
      if (next.enabled && listenError) {
        const err = listenError;
        config = previous;
        saveConfig(previous);
        await restart();
        return { ok: false, error: err };
      }
      return status();
    },
    regenerateToken() {
      config = { ...config, token: newToken() };
      saveConfig(config);
      return status();
    },
    getPending() {
      cleanupExpired();
      return [...pending.values()];
    },
    ack(id) {
      if (typeof id !== "string" || !id) return false;
      return pending.delete(id);
    },
  };
}

module.exports = {
  createWhisperIntake,
  DEFAULT_PORT,
  MAX_TEXT_LENGTH,
  MAX_PENDING,
};
