"use strict";

/**
 * Local stdio MCP client for the main process (explicit click only).
 *
 * Spawns the user's command WITHOUT a shell (quoted-argument tokenizer),
 * speaks newline-delimited JSON-RPC over stdin/stdout (MCP stdio
 * transport): initialize -> notifications/initialized -> tools/list or
 * tools/call. Per-request timeouts (~15s), output caps, and the child
 * is always killed/cleaned up — including on errors/timeouts.
 *
 * Narrow IPC only (main.cjs "mcp:stdio-tools" / "mcp:stdio-call");
 * the renderer never gets raw process access.
 */

const { spawn } = require("node:child_process");

let PACKAGE_VERSION = "0.0.0";
try {
  PACKAGE_VERSION = String(require("../package.json").version || PACKAGE_VERSION);
} catch {
  // Keep fallback version.
}

const MAX_COMMAND_LENGTH = 1024;
const MAX_ARGS = 64;
const MAX_TOOL_PAGES = 5;
const MAX_TOOLS = 1000;
const MAX_STDOUT_LINE = 2 * 1024 * 1024;
const MAX_STDERR = 16 * 1024;
const MAX_TOOL_DESCRIPTION = 1000;
const MAX_TOOL_NAME = 256;
const MAX_ARGS_JSON = 100 * 1024;
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_TIMEOUT_MS = 60000;
const PROTOCOL_VERSION = "2025-03-26";
const CLIENT_INFO = { name: "crew-crows", version: PACKAGE_VERSION };

function formatTimeout(ms) {
  if (ms >= 1000) return `${Math.round(ms / 1000)}s`;
  return `${ms}ms`;
}

function clampTimeout(ms) {
  if (Number.isInteger(ms) && ms >= 100 && ms <= MAX_TIMEOUT_MS) return ms;
  return DEFAULT_TIMEOUT_MS;
}

/**
 * Tokenize a command line with single/double quotes and backslash
 * escapes. Pure; returns { ok:true, argv } or { ok:false, error }.
 */
function tokenizeCommand(input) {
  if (typeof input !== "string") {
    return { ok: false, error: "Command line is invalid." };
  }
  const line = input.trim();
  if (!line) {
    return { ok: false, error: "Command line is required." };
  }
  if (line.length > MAX_COMMAND_LENGTH) {
    return {
      ok: false,
      error: `Command line is too long (max ${MAX_COMMAND_LENGTH}).`,
    };
  }
  for (let i = 0; i < line.length; i += 1) {
    const code = line.charCodeAt(i);
    if (code < 32 || code === 127) {
      return {
        ok: false,
        error: "Command line can't contain newlines or control characters.",
      };
    }
  }
  const args = [];
  let cur = "";
  let quote = null;
  let hasToken = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
        continue;
      }
      if (quote === '"' && ch === "\\" && i + 1 < line.length) {
        i += 1;
        cur += line[i];
        hasToken = true;
        continue;
      }
      cur += ch;
      hasToken = true;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
    } else if (ch === "\\" && i + 1 < line.length) {
      i += 1;
      cur += line[i];
      hasToken = true;
    } else if (/\s/.test(ch)) {
      if (hasToken) {
        args.push(cur);
        cur = "";
        hasToken = false;
      }
    } else {
      cur += ch;
      hasToken = true;
    }
  }
  if (quote) {
    return { ok: false, error: "Command line has an unterminated quote." };
  }
  if (hasToken) args.push(cur);
  if (args.length === 0 || !args[0]) {
    return { ok: false, error: "Command line is required." };
  }
  if (args.length > MAX_ARGS) {
    return { ok: false, error: `Too many arguments (max ${MAX_ARGS}).` };
  }
  return { ok: true, argv: args };
}

function rpcMessage(error) {
  if (error && typeof error === "object") {
    const msg = typeof error.message === "string" ? error.message.trim() : "";
    const code = typeof error.code === "number" ? error.code : undefined;
    if (msg) return (code !== undefined ? `${msg} (code ${code})` : msg).slice(0, 240);
    if (code !== undefined) return `server error (code ${code})`;
  }
  return "unknown server error";
}

function spawnErrorMessage(exe, err) {
  const label = String(exe || "command").slice(0, 80);
  const code = err && typeof err.code === "string" ? err.code : "";
  if (code === "ENOENT") {
    return `couldn't start "${label}" — command not found on this device.`;
  }
  if (code === "EACCES") {
    return `couldn't start "${label}" — permission denied.`;
  }
  if (code === "E2BIG") {
    return `couldn't start "${label}" — command line too long.`;
  }
  return `couldn't start "${label}".`;
}

function parseToolsResult(result) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return { ok: false, error: "bad response — tools/list result wasn't an object." };
  }
  if (!Array.isArray(result.tools)) {
    return {
      ok: false,
      error: "bad response — tools/list didn't include a tools array.",
    };
  }
  const tools = [];
  const seen = new Set();
  for (const raw of result.tools) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    if (typeof raw.name !== "string") continue;
    const name = raw.name.trim();
    if (!name || name.length > MAX_TOOL_NAME || seen.has(name)) continue;
    seen.add(name);
    const tool = { name };
    if (typeof raw.description === "string" && raw.description.trim()) {
      tool.description = raw.description.trim().slice(0, MAX_TOOL_DESCRIPTION);
    }
    if (
      raw.inputSchema &&
      typeof raw.inputSchema === "object" &&
      !Array.isArray(raw.inputSchema)
    ) {
      tool.inputSchema = raw.inputSchema;
    }
    tools.push(tool);
  }
  const nextCursor =
    typeof result.nextCursor === "string" && result.nextCursor.trim()
      ? result.nextCursor.trim()
      : undefined;
  return { ok: true, tools, ...(nextCursor ? { nextCursor } : {}) };
}

const SENSITIVE_ENV_RE =
  /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|COOKIE|CREDENTIAL|AUTH|SESSION)/i;
function scrubMcpEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (SENSITIVE_ENV_RE.test(key)) continue;
    env[key] = value;
  }
  return env;
}

async function runSession(argv, timeoutMs, action) {
  let child;
  try {
    child = spawn(argv[0], argv.slice(1), {
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: scrubMcpEnv(),
    });
  } catch (err) {
    return { ok: false, error: spawnErrorMessage(argv[0], err) };
  }

  return await new Promise((resolve) => {
    let settled = false;
    let closed = false;
    let buffer = "";
    let stderrBytes = 0;
    let spawnError = null;
    let exitInfo = null;
    let nextId = 1;
    const pending = new Map();

    function rejectAll(message) {
      for (const [key, entry] of pending) {
        clearTimeout(entry.timer);
        pending.delete(key);
        entry.reject(new Error(message));
      }
    }

    function cleanup() {
      if (closed) return;
      closed = true;
      // Reject anything still waiting (e.g. after an early result).
      rejectAll("stdio server closed.");
      try {
        if (child.stdin && !child.stdin.destroyed) child.stdin.end();
      } catch {
        // Already closed.
      }
      try {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGTERM");
          const killTimer = setTimeout(() => {
            try {
              if (child.exitCode === null && child.signalCode === null) {
                child.kill("SIGKILL");
              }
            } catch {
              // Already gone.
            }
          }, 500);
          if (typeof killTimer.unref === "function") killTimer.unref();
        }
      } catch {
        // Already gone.
      }
    }

    function finish(result) {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    }

    function writeMessage(message) {
      try {
        if (!child.stdin || child.stdin.destroyed) {
          throw new Error("stdio server stdin is closed.");
        }
        child.stdin.write(`${JSON.stringify(message)}\n`);
      } catch {
        // Request will reject via exit/close or timeout.
      }
    }

    function handleLine(line) {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (trimmed.length > MAX_STDOUT_LINE) {
        rejectAll("stdio server sent a reply that was too large.");
        return;
      }
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        // Ignore noisy non-JSON stdout lines (servers should use stderr).
        return;
      }
      if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;
      if (msg.id === undefined || msg.id === null) return;
      const key = String(msg.id);
      const entry = pending.get(key);
      if (!entry) return;
      pending.delete(key);
      clearTimeout(entry.timer);
      entry.resolve(msg);
    }

    function request(method, params) {
      return new Promise((resolveRequest, rejectRequest) => {
        if (spawnError) {
          rejectRequest(new Error(spawnErrorMessage(argv[0], spawnError)));
          return;
        }
        if (exitInfo) {
          rejectRequest(
            new Error(
              `stdio server exited before answering${
                exitInfo.code !== null && exitInfo.code !== undefined
                  ? ` (code ${exitInfo.code})`
                  : ""
              }.`,
            ),
          );
          return;
        }
        const id = nextId;
        nextId += 1;
        const timer = setTimeout(() => {
          pending.delete(String(id));
          rejectRequest(
            new Error(`timeout — no answer within ${formatTimeout(timeoutMs)}.`),
          );
        }, timeoutMs);
        pending.set(String(id), {
          resolve: resolveRequest,
          reject: rejectRequest,
          timer,
        });
        writeMessage({
          jsonrpc: "2.0",
          id,
          method,
          ...(params !== undefined ? { params } : {}),
        });
      });
    }

    child.on("error", (err) => {
      spawnError = err;
      rejectAll(spawnErrorMessage(argv[0], err));
    });
    child.on("close", (code) => {
      exitInfo = { code };
      if (!settled) {
        rejectAll(
          `stdio server exited before answering${
            typeof code === "number" ? ` (code ${code})` : ""
          }.`,
        );
      }
    });
    child.stdin.on("error", () => {
      // EPIPE after the child exits is reported through close/request reject.
    });
    child.stderr.on("data", (chunk) => {
      stderrBytes += chunk.length;
      // Bounded swallow: diagnostics never cross to the renderer.
      if (stderrBytes > MAX_STDERR) {
        // Keep draining without buffering.
      }
    });
    if (child.stdout && typeof child.stdout.setEncoding === "function") {
      child.stdout.setEncoding("utf8");
    }
    child.stdout.on("data", (chunk) => {
      if (closed || settled) return;
      buffer += chunk;
      if (buffer.length > MAX_STDOUT_LINE * 2) {
        rejectAll("stdio server sent too much output.");
        finish({ ok: false, error: "stdio server sent too much output." });
        return;
      }
      let idx = buffer.indexOf("\n");
      while (idx !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, "");
        buffer = buffer.slice(idx + 1);
        if (line.length > MAX_STDOUT_LINE) {
          rejectAll("stdio server sent a reply that was too large.");
          finish({ ok: false, error: "stdio server sent a reply that was too large." });
          return;
        }
        handleLine(line);
        idx = buffer.indexOf("\n");
      }
    });
    child.stdout.on("end", () => {
      if (closed || settled) return;
      const rest = buffer.trim();
      buffer = "";
      if (rest) handleLine(rest);
    });

    (async () => {
      try {
        const initReply = await request("initialize", {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: CLIENT_INFO,
        });
        if (initReply.error) {
          return finish({
            ok: false,
            error: `handshake failed — ${rpcMessage(initReply.error)}`,
          });
        }
        if (
          !initReply.result ||
          typeof initReply.result !== "object" ||
          Array.isArray(initReply.result)
        ) {
          return finish({
            ok: false,
            error:
              "handshake failed — the server returned an invalid initialize result.",
          });
        }
        writeMessage({ jsonrpc: "2.0", method: "notifications/initialized" });
        const result = await action({ request });
        finish(result);
      } catch (err) {
        const message =
          err && typeof err.message === "string" && err.message
            ? err.message.split("\n")[0].slice(0, 300)
            : "stdio server failed.";
        finish({ ok: false, error: message });
      }
    })();
  });
}

async function actionListTools({ request }) {
  const tools = [];
  const seenCursors = new Set();
  let cursor;
  for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
    const reply = await request("tools/list", cursor ? { cursor } : {});
    if (reply.error) {
      return { ok: false, error: `server error — ${rpcMessage(reply.error)}` };
    }
    const parsed = parseToolsResult(reply.result);
    if (!parsed.ok) return parsed;
    tools.push(...parsed.tools);
    if (tools.length >= MAX_TOOLS) {
      tools.length = MAX_TOOLS;
      break;
    }
    const next = parsed.nextCursor;
    if (!next || seenCursors.has(next)) break;
    seenCursors.add(next);
    cursor = next;
  }
  return { ok: true, tools };
}

async function actionCallTool({ request }, name, args) {
  const reply = await request("tools/call", { name, arguments: args });
  if (reply.error) {
    return { ok: false, error: `server error — ${rpcMessage(reply.error)}` };
  }
  const result = reply.result;
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return {
      ok: false,
      error: "bad response — the tool returned an invalid result.",
    };
  }
  const parts = [];
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      if (!item || typeof item !== "object") continue;
      if (item.type === "text" && typeof item.text === "string") {
        parts.push(item.text);
      } else if (
        item.type === "resource" &&
        item.resource &&
        typeof item.resource === "object" &&
        typeof item.resource.text === "string"
      ) {
        parts.push(item.resource.text);
      }
    }
  }
  let text = parts.join("\n");
  if (!text && result.structuredContent !== undefined) {
    try {
      text = JSON.stringify(result.structuredContent, null, 2);
    } catch {
      text = "";
    }
  }
  return { ok: true, text };
}

async function listTools(command, timeoutMs) {
  const parsed = tokenizeCommand(command);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  return runSession(parsed.argv, clampTimeout(timeoutMs), actionListTools);
}

async function callTool(command, name, args, timeoutMs) {
  const parsed = tokenizeCommand(command);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const toolName = typeof name === "string" ? name.trim() : "";
  if (!toolName || toolName.length > MAX_TOOL_NAME) {
    return { ok: false, error: "Tool name is invalid." };
  }
  let cleanArgs = {};
  if (args !== undefined && args !== null) {
    if (typeof args !== "object" || Array.isArray(args)) {
      return { ok: false, error: "Tool arguments are invalid." };
    }
    let size = 0;
    try {
      size = JSON.stringify(args).length;
    } catch {
      return { ok: false, error: "Tool arguments are invalid." };
    }
    if (size > MAX_ARGS_JSON) {
      return { ok: false, error: "Tool arguments are too large." };
    }
    cleanArgs = args;
  }
  return runSession(parsed.argv, clampTimeout(timeoutMs), (ctx) =>
    actionCallTool(ctx, toolName, cleanArgs),
  );
}

module.exports = {
  tokenizeCommand,
  parseToolsResult,
  listTools,
  callTool,
  MAX_COMMAND_LENGTH,
  DEFAULT_TIMEOUT_MS,
};
