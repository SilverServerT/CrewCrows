import { version as CREW_VERSION } from "../../package.json";
import {
  connectionAuthHeaders,
  templateById,
  type ConnectionTemplate,
} from "./connectionTemplates";
import type {
  ConnectionEntry,
  NetFetchFn,
  NetFetchResult,
} from "./connections";

/**
 * MCP client (Streamable HTTP + local stdio dispatch).
 *
 * Streamable HTTP flow per MCP spec 2025-03-26:
 *   POST initialize (JSON-RPC 2.0) -> read Mcp-Session-Id response header
 *   POST notifications/initialized (no id; tolerate 202/204/empty)
 *   POST tools/list (follow nextCursor, capped) / POST tools/call
 *
 * Responses may be plain application/json or an SSE stream
 * (text/event-stream, `data:` lines separated by blank lines). Only
 * explicit user clicks (Settings Test / Fetch) ever call this — never
 * on load, never polled. Local stdio servers run in the desktop main
 * process (electron/mcpStdio.cjs, no shell) through narrow IPC.
 */

export const MCP_PROTOCOL_VERSION = "2025-03-26";
export const MCP_TIMEOUT_MS = 15000;
const MCP_MAX_PAGES = 5;
const MCP_MAX_TOOLS = 1000;

export type McpTool = {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
};

export type McpErrorKind =
  | "auth"
  | "timeout"
  | "network"
  | "handshake"
  | "bad-response"
  | "rpc-error"
  | "server"
  | "http"
  | "bad-url"
  | "stdio";

export type McpFailure = {
  ok: false;
  error: string;
  kind?: McpErrorKind;
  status?: number;
};

export type McpHandshakeResult =
  | { ok: true; protocolVersion: string; sessionId?: string }
  | McpFailure;

export type McpListToolsResult =
  | { ok: true; tools: McpTool[] }
  | McpFailure;

export type McpCallToolResult =
  | { ok: true; text: string; isError?: boolean }
  | McpFailure;

export type McpStdioToolsResult =
  | { ok: true; tools: McpTool[] }
  | { ok: false; error: string };

export type McpStdioCallResult =
  | { ok: true; text: string }
  | { ok: false; error: string };

export type StdioToolsFn = (args: {
  command: string;
  timeoutMs?: number;
}) => Promise<McpStdioToolsResult>;

export type StdioCallFn = (args: {
  command: string;
  name: string;
  arguments?: Record<string, unknown>;
  timeoutMs?: number;
}) => Promise<McpStdioCallResult>;

export type McpDeps = {
  /** Desktop main-process fetch proxy (tests inject a fake). */
  netFetchFn?: NetFetchFn;
  /** Renderer fetch fallback for browser/dev/tests. */
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  /** Once aborted, nothing more is sent to an HTTP server. */
  signal?: AbortSignal;
  secret?: string;
  username?: string;
  template?: ConnectionTemplate | null;
  /** Stdio desktop IPC overrides (tests inject fakes). */
  stdioToolsFn?: StdioToolsFn;
  stdioCallFn?: StdioCallFn;
};

type Bridge = {
  netFetch?: NetFetchFn;
  mcpStdioTools?: StdioToolsFn;
  mcpStdioCall?: StdioCallFn;
};

function bridge(): Bridge | undefined {
  try {
    const win = (
      globalThis as unknown as {
        window?: { crewDesktop?: Bridge };
      }
    ).window;
    return win?.crewDesktop;
  } catch {
    return undefined;
  }
}

function fail(error: string, kind?: McpErrorKind, status?: number): McpFailure {
  return {
    ok: false,
    error,
    ...(kind ? { kind } : {}),
    ...(status !== undefined ? { status } : {}),
  };
}

function formatTimeout(timeoutMs: number): string {
  if (timeoutMs >= 1000) return `${Math.round(timeoutMs / 1000)}s`;
  return `${timeoutMs}ms`;
}

function isStdioEntryUrl(url: string): boolean {
  return typeof url === "string" && /^stdio:\/\//i.test(url.trim());
}

function stdioCommand(url: string): string {
  return url.trim().replace(/^stdio:\/\//i, "").trim();
}

function isStdioEntry(
  entry: Pick<ConnectionEntry, "url">,
  template: ConnectionTemplate | null,
): boolean {
  return isStdioEntryUrl(entry.url) || template?.id === "mcp-stdio";
}

function resolveTemplate(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: McpDeps,
): ConnectionTemplate | null {
  if (deps.template !== undefined) return deps.template;
  return templateById(entry.templateId);
}

// ---------------------------------------------------------------------------
// Pure response parsing helpers (plain JSON / SSE / JSON-RPC)
// ---------------------------------------------------------------------------

export type JsonRpcResponse = {
  jsonrpc?: string;
  id?: string | number | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

export type ParseMcpResponseResult =
  | { ok: true; message: JsonRpcResponse }
  | {
      ok: false;
      kind: "rpc-error" | "bad-response";
      error: string;
      /** Raw server message when the body was a JSON-RPC error object. */
      rpcMessage?: string;
    };

function rpcErrorMessage(error: unknown): string {
  if (error && typeof error === "object") {
    const rec = error as Record<string, unknown>;
    const msg = typeof rec.message === "string" ? rec.message.trim() : "";
    const code = typeof rec.code === "number" ? rec.code : undefined;
    if (msg) return code !== undefined ? `${msg} (code ${code})` : msg;
    if (code !== undefined) return `server error (code ${code})`;
  }
  return "unknown server error";
}

/**
 * Parse an SSE body into JSON messages. Events are separated by blank
 * lines; `data:` lines of one event are joined with "\n". Non-JSON
 * blocks (keepalive comments, [DONE]) are skipped.
 */
export function parseSseMessages(bodyText: string): unknown[] {
  const messages: unknown[] = [];
  const normalized = bodyText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = normalized.split(/\n\n+/);
  for (const block of blocks) {
    const dataLines: string[] = [];
    for (const rawLine of block.split("\n")) {
      if (rawLine.startsWith(":")) continue;
      if (rawLine.startsWith("data:")) {
        let value = rawLine.slice(5);
        if (value.startsWith(" ")) value = value.slice(1);
        dataLines.push(value);
      }
    }
    if (dataLines.length === 0) continue;
    const joined = dataLines.join("\n").trim();
    if (!joined || joined === "[DONE]") continue;
    try {
      const parsed = JSON.parse(joined) as unknown;
      if (Array.isArray(parsed)) messages.push(...parsed);
      else messages.push(parsed);
    } catch {
      // Ignore non-JSON event blocks; caller reports bad response if no match.
    }
  }
  return messages;
}

function responseCandidates(
  bodyText: string,
  contentType: string | undefined,
): unknown[] | null {
  const trimmed = typeof bodyText === "string" ? bodyText.trim() : "";
  if (!trimmed) return null;
  const isSse = /text\/event-stream/i.test(contentType ?? "");
  if (isSse) {
    const messages = parseSseMessages(trimmed);
    return messages.length > 0 ? messages : null;
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    if (/^(?:data|event|id|retry):/m.test(trimmed)) {
      const messages = parseSseMessages(trimmed);
      return messages.length > 0 ? messages : null;
    }
    return null;
  }
}

/**
 * Extract the JSON-RPC response matching `expectedId` from a plain
 * JSON or SSE MCP response body. Server error objects become
 * `kind: "rpc-error"` with a plain-language message.
 */
export function parseMcpResponse(
  bodyText: string,
  contentType: string | undefined,
  expectedId: number | string,
): ParseMcpResponseResult {
  const candidates = responseCandidates(bodyText, contentType);
  if (!candidates) {
    return {
      ok: false,
      kind: "bad-response",
      error: "the server didn't return MCP JSON-RPC.",
    };
  }
  const match = candidates.find((msg): msg is JsonRpcResponse => {
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return false;
    const rec = msg as Record<string, unknown>;
    if (rec.id === undefined || rec.id === null) return false;
    return String(rec.id) === String(expectedId);
  });
  if (!match) {
    return {
      ok: false,
      kind: "bad-response",
      error: "no JSON-RPC reply matched the request.",
    };
  }
  if (match.error && typeof match.error === "object") {
    const message = rpcErrorMessage(match.error);
    return {
      ok: false,
      kind: "rpc-error",
      error: message,
      rpcMessage: message,
    };
  }
  return { ok: true, message: match };
}

export function parseToolsListResult(
  result: unknown,
): { ok: true; tools: McpTool[]; nextCursor?: string } | McpFailure {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return fail("bad response — tools/list result wasn't an object.", "bad-response");
  }
  const rec = result as Record<string, unknown>;
  if (!Array.isArray(rec.tools)) {
    return fail("bad response — tools/list didn't include a tools array.", "bad-response");
  }
  const tools: McpTool[] = [];
  const seen = new Set<string>();
  for (const raw of rec.tools) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const t = raw as Record<string, unknown>;
    if (typeof t.name !== "string") continue;
    const name = t.name.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const tool: McpTool = { name };
    if (typeof t.description === "string" && t.description.trim()) {
      tool.description = t.description.trim();
    }
    if (
      t.inputSchema &&
      typeof t.inputSchema === "object" &&
      !Array.isArray(t.inputSchema)
    ) {
      tool.inputSchema = t.inputSchema as Record<string, unknown>;
    }
    tools.push(tool);
  }
  const nextCursor =
    typeof rec.nextCursor === "string" && rec.nextCursor.trim()
      ? rec.nextCursor.trim()
      : undefined;
  return { ok: true, tools, ...(nextCursor ? { nextCursor } : {}) };
}

export function extractToolCallText(
  result: unknown,
): { ok: true; text: string; isError?: boolean } | McpFailure {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return fail("bad response — tools/call result wasn't an object.", "bad-response");
  }
  const rec = result as Record<string, unknown>;
  const isError = rec.isError === true;
  const parts: string[] = [];
  if (Array.isArray(rec.content)) {
    for (const raw of rec.content) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Record<string, unknown>;
      if (item.type === "text" && typeof item.text === "string") {
        parts.push(item.text);
      } else if (
        item.type === "resource" &&
        item.resource &&
        typeof item.resource === "object"
      ) {
        const resource = item.resource as Record<string, unknown>;
        if (typeof resource.text === "string") parts.push(resource.text);
      }
    }
  }
  let text = parts.join("\n");
  if (!text) {
    if (rec.structuredContent !== undefined) {
      try {
        text = JSON.stringify(rec.structuredContent, null, 2);
      } catch {
        text = "";
      }
    } else if (Array.isArray(rec.content) && rec.content.length > 0) {
      try {
        text = JSON.stringify(rec.content);
      } catch {
        text = "";
      }
    }
  }
  return { ok: true, text, ...(isError ? { isError: true } : {}) };
}

// ---------------------------------------------------------------------------
// HTTP transport (netFetch proxy -> renderer fetch fallback)
// ---------------------------------------------------------------------------

type McpHttpResponse = {
  status: number;
  bodyText: string;
  headers: Record<string, string>;
  truncated?: boolean;
};

class McpTransportError extends Error {
  kind: "timeout" | "network";
  constructor(kind: "timeout" | "network") {
    super(kind === "timeout" ? "timeout" : "network");
    this.kind = kind;
  }
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "AbortError") return true;
  if (
    typeof err === "object" &&
    err !== null &&
    ((err as { name?: unknown }).name === "AbortError" ||
      (typeof (err as { message?: unknown }).message === "string" &&
        (err as { message: string }).message.includes("net:timeout")))
  ) {
    return true;
  }
  return false;
}

function lowerHeaders(
  raw: Record<string, string> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") out[key.toLowerCase()] = value;
  }
  return out;
}

function readFetchHeaders(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  const headers = (res as { headers?: unknown }).headers;
  if (!headers) return out;
  if (typeof (headers as Headers).get === "function") {
    for (const key of ["content-type", "mcp-session-id", "location"]) {
      try {
        const value = (headers as Headers).get(key);
        if (value) out[key] = value;
      } catch {
        // Header access failed; treat as absent.
      }
    }
    return out;
  }
  if (typeof headers === "object") {
    for (const [key, value] of Object.entries(
      headers as Record<string, unknown>,
    )) {
      if (typeof value === "string") out[key.toLowerCase()] = value;
    }
  }
  return out;
}

async function httpPost(
  url: string,
  headers: Record<string, string>,
  body: string,
  timeoutMs: number,
  deps: McpDeps,
): Promise<McpHttpResponse> {
  // Checked per request: opening a session takes several before the tool call.
  if (deps.signal?.aborted) throw new McpTransportError("network");
  const netFetchFn = deps.netFetchFn ?? (!deps.fetchFn ? bridge()?.netFetch : undefined);
  if (netFetchFn) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res: NetFetchResult = await Promise.race([
        netFetchFn({ url, method: "POST", headers, body, timeoutMs }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new McpTransportError("timeout")),
            timeoutMs,
          );
        }),
      ]);
      return {
        status: res.status,
        bodyText: typeof res.bodyText === "string" ? res.bodyText : "",
        headers: lowerHeaders(res.headers),
        ...(res.truncated !== undefined ? { truncated: res.truncated } : {}),
      };
    } catch (err) {
      if (err instanceof McpTransportError) throw err;
      if (isAbortError(err)) throw new McpTransportError("timeout");
      throw new McpTransportError("network");
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  const fetchFn = deps.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: "POST",
      headers,
      body,
      credentials: "omit",
      signal: controller.signal,
    });
    let bodyText = "";
    if (typeof res.text === "function") {
      try {
        bodyText = await res.text();
      } catch {
        bodyText = "";
      }
    }
    return {
      status: res.status,
      bodyText,
      headers: readFetchHeaders(res),
    };
  } catch (err) {
    if (isAbortError(err)) throw new McpTransportError("timeout");
    throw new McpTransportError("network");
  } finally {
    clearTimeout(timer);
  }
}

function transportFailure(err: unknown, timeoutMs: number): McpFailure {
  if (err instanceof McpTransportError) {
    if (err.kind === "timeout") {
      return fail(
        `timeout — no answer within ${formatTimeout(timeoutMs)}.`,
        "timeout",
      );
    }
    return fail(
      "network — couldn't reach the MCP server (DNS, connection, or CORS).",
      "network",
    );
  }
  if (isAbortError(err)) {
    return fail(
      `timeout — no answer within ${formatTimeout(timeoutMs)}.`,
      "timeout",
    );
  }
  return fail(
    "network — couldn't reach the MCP server (DNS, connection, or CORS).",
    "network",
  );
}

function statusFailure(status: number): McpFailure {
  if (status === 401 || status === 403) {
    return fail(
      `auth rejected (HTTP ${status}) — check the token or key.`,
      "auth",
      status,
    );
  }
  return fail(`server answered HTTP ${status}.`, "http", status);
}

// ---------------------------------------------------------------------------
// Streamable HTTP session
// ---------------------------------------------------------------------------

type McpSession = {
  url: string;
  headers: Record<string, string>;
  protocolVersion: string;
  sessionId?: string;
  nextId: number;
  deps: McpDeps;
};

function validateMcpUrl(url: string): McpFailure | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return fail("bad url — that doesn't look like a valid MCP endpoint URL.", "bad-url");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return fail(
      "bad url — MCP needs an http:// or https:// endpoint.",
      "bad-url",
    );
  }
  if (!parsed.hostname) {
    return fail("bad url — the MCP endpoint needs a host.", "bad-url");
  }
  if (parsed.username || parsed.password) {
    return fail(
      "bad url — URLs with embedded credentials aren't allowed.",
      "bad-url",
    );
  }
  return null;
}

function createSession(
  url: string,
  template: ConnectionTemplate | null,
  deps: McpDeps,
): McpSession {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (template) {
    Object.assign(
      headers,
      connectionAuthHeaders(template, deps.secret, deps.username),
    );
  }
  return {
    url,
    headers,
    protocolVersion: MCP_PROTOCOL_VERSION,
    nextId: 1,
    deps,
  };
}

function sessionHeaders(session: McpSession): Record<string, string> {
  return {
    ...session.headers,
    ...(session.sessionId ? { "Mcp-Session-Id": session.sessionId } : {}),
    "MCP-Protocol-Version": session.protocolVersion,
  };
}

async function sendRequest(
  session: McpSession,
  method: string,
  params: Record<string, unknown> | undefined,
  timeoutMs: number,
): Promise<{ ok: true; result: unknown } | McpFailure> {
  const id = session.nextId;
  session.nextId += 1;
  const headers = sessionHeaders(session);
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id,
    method,
    ...(params !== undefined ? { params } : {}),
  });
  let res: McpHttpResponse;
  try {
    res = await httpPost(session.url, headers, body, timeoutMs, session.deps);
  } catch (err) {
    return transportFailure(err, timeoutMs);
  }
  if (res.status === 401 || res.status === 403) {
    return statusFailure(res.status);
  }
  if (res.status < 200 || res.status >= 300) {
    return statusFailure(res.status);
  }
  const sessionHeader = res.headers["mcp-session-id"];
  if (sessionHeader && !session.sessionId) {
    session.sessionId = sessionHeader.trim();
  }
  const contentType = res.headers["content-type"];
  const parsed = parseMcpResponse(res.bodyText, contentType, id);
  if (!parsed.ok) {
    if (parsed.kind === "rpc-error") {
      return fail(parsed.rpcMessage ?? parsed.error, "rpc-error");
    }
    return fail(
      `bad response — ${parsed.error}`,
      "bad-response",
    );
  }
  return { ok: true, result: parsed.message.result };
}

async function sendNotification(
  session: McpSession,
  method: string,
  params: Record<string, unknown> | undefined,
  timeoutMs: number,
): Promise<{ ok: true } | McpFailure> {
  const headers = sessionHeaders(session);
  const body = JSON.stringify({
    jsonrpc: "2.0",
    method,
    ...(params !== undefined ? { params } : {}),
  });
  let res: McpHttpResponse;
  try {
    res = await httpPost(session.url, headers, body, timeoutMs, session.deps);
  } catch (err) {
    return transportFailure(err, timeoutMs);
  }
  if (res.status === 401 || res.status === 403) {
    return statusFailure(res.status);
  }
  if (res.status < 200 || res.status >= 300) {
    return statusFailure(res.status);
  }
  // 202/204/empty (or any 2xx) is accepted for notifications.
  return { ok: true };
}

type OpenSessionResult =
  | { ok: true; session: McpSession }
  | McpFailure;

async function openSession(
  entry: Pick<ConnectionEntry, "url">,
  template: ConnectionTemplate | null,
  deps: McpDeps,
  timeoutMs: number,
): Promise<OpenSessionResult> {
  const urlFailure = validateMcpUrl(entry.url);
  if (urlFailure) return urlFailure;
  const session = createSession(entry.url, template, deps);
  const init = await sendRequest(
    session,
    "initialize",
    {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "crew-crows", version: CREW_VERSION },
    },
    timeoutMs,
  );
  if (!init.ok) {
    if (init.kind === "rpc-error" || init.kind === "bad-response") {
      return fail(`handshake failed — ${init.error}`, "handshake");
    }
    return init;
  }
  if (
    !init.result ||
    typeof init.result !== "object" ||
    Array.isArray(init.result)
  ) {
    return fail(
      "handshake failed — the server returned an invalid initialize result.",
      "handshake",
    );
  }
  const initResult = init.result as Record<string, unknown>;
  if (
    typeof initResult.protocolVersion === "string" &&
    initResult.protocolVersion.trim()
  ) {
    session.protocolVersion = initResult.protocolVersion.trim();
  }
  const notif = await sendNotification(
    session,
    "notifications/initialized",
    undefined,
    timeoutMs,
  );
  if (!notif.ok) return notif;
  return { ok: true, session };
}

// ---------------------------------------------------------------------------
// Stdio dispatch (desktop main process IPC, or injected test fake)
// ---------------------------------------------------------------------------

function normalizeStdioTools(raw: unknown): McpTool[] | McpFailure {
  if (!Array.isArray(raw)) {
    return fail(
      "bad response — the local MCP server returned an invalid tool list.",
      "bad-response",
    );
  }
  const parsed = parseToolsListResult({ tools: raw });
  if (!parsed.ok) return parsed;
  return parsed.tools;
}

async function stdioTools(
  command: string,
  timeoutMs: number,
  deps: McpDeps,
): Promise<McpListToolsResult> {
  if (!command) {
    return fail(
      "stdio — command line is required after stdio://.",
      "stdio",
    );
  }
  const fn = deps.stdioToolsFn ?? bridge()?.mcpStdioTools;
  if (!fn) {
    return fail(
      "stdio — local stdio MCP servers need the desktop app.",
      "stdio",
    );
  }
  try {
    const res = await fn({ command, timeoutMs });
    if (!res || typeof res !== "object") {
      return fail(
        "stdio — the local MCP server returned an invalid reply.",
        "stdio",
      );
    }
    if (!res.ok) {
      return fail(
        typeof res.error === "string" && res.error
          ? res.error
          : "stdio — couldn't start the local MCP server.",
        "stdio",
      );
    }
    const tools = normalizeStdioTools(res.tools);
    if (!Array.isArray(tools)) return tools;
    return { ok: true, tools };
  } catch {
    return fail(
      "stdio — couldn't start the local MCP server.",
      "stdio",
    );
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Perform just the initialize + initialized handshake (used by probe). */
export async function mcpHandshake(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: McpDeps = {},
): Promise<McpHandshakeResult> {
  const template = resolveTemplate(entry, deps);
  const timeoutMs = deps.timeoutMs ?? MCP_TIMEOUT_MS;
  if (isStdioEntry(entry, template)) {
    const toolsResult = await stdioTools(
      stdioCommand(entry.url),
      timeoutMs,
      deps,
    );
    if (!toolsResult.ok) return toolsResult;
    return { ok: true, protocolVersion: MCP_PROTOCOL_VERSION };
  }
  const opened = await openSession(entry, template, deps, timeoutMs);
  if (!opened.ok) return opened;
  return {
    ok: true,
    protocolVersion: opened.session.protocolVersion,
    ...(opened.session.sessionId
      ? { sessionId: opened.session.sessionId }
      : {}),
  };
}

/** Connect, handshake, and list tools (follows nextCursor up to 5 pages). */
export async function listMcpTools(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: McpDeps = {},
): Promise<McpListToolsResult> {
  const template = resolveTemplate(entry, deps);
  const timeoutMs = deps.timeoutMs ?? MCP_TIMEOUT_MS;
  if (isStdioEntry(entry, template)) {
    return stdioTools(stdioCommand(entry.url), timeoutMs, deps);
  }
  const opened = await openSession(entry, template, deps, timeoutMs);
  if (!opened.ok) return opened;
  const session = opened.session;
  const tools: McpTool[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MCP_MAX_PAGES; page += 1) {
    const params: Record<string, unknown> = cursor ? { cursor } : {};
    const reply = await sendRequest(session, "tools/list", params, timeoutMs);
    if (!reply.ok) {
      if (reply.kind === "rpc-error") {
        return fail(`server error — ${reply.error}`, "server");
      }
      return reply;
    }
    const parsed = parseToolsListResult(reply.result);
    if (!parsed.ok) return parsed;
    tools.push(...parsed.tools);
    if (tools.length >= MCP_MAX_TOOLS) {
      tools.length = MCP_MAX_TOOLS;
      break;
    }
    const next = parsed.nextCursor;
    if (!next || seenCursors.has(next)) break;
    seenCursors.add(next);
    cursor = next;
  }
  return { ok: true, tools };
}

/** Call one MCP tool and return its text content. */
export async function callMcpTool(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  name: string,
  args: Record<string, unknown> = {},
  deps: McpDeps = {},
): Promise<McpCallToolResult> {
  const toolName = typeof name === "string" ? name.trim() : "";
  if (!toolName) {
    return fail("bad response — a tool name is required.", "bad-response");
  }
  const template = resolveTemplate(entry, deps);
  const timeoutMs = deps.timeoutMs ?? MCP_TIMEOUT_MS;
  if (isStdioEntry(entry, template)) {
    const command = stdioCommand(entry.url);
    if (!command) {
      return fail(
        "stdio — command line is required after stdio://.",
        "stdio",
      );
    }
    const fn = deps.stdioCallFn ?? bridge()?.mcpStdioCall;
    if (!fn) {
      return fail(
        "stdio — local stdio MCP servers need the desktop app.",
        "stdio",
      );
    }
    try {
      const res = await fn({
        command,
        name: toolName,
        arguments: args ?? {},
        timeoutMs,
      });
      if (res && res.ok) return { ok: true, text: res.text };
      return fail(
        res && typeof res.error === "string" && res.error
          ? res.error
          : "stdio — couldn't call that tool on the local MCP server.",
        "stdio",
      );
    } catch {
      return fail(
        "stdio — couldn't call that tool on the local MCP server.",
        "stdio",
      );
    }
  }
  const opened = await openSession(entry, template, deps, timeoutMs);
  if (!opened.ok) return opened;
  const reply = await sendRequest(
    opened.session,
    "tools/call",
    { name: toolName, arguments: args ?? {} },
    timeoutMs,
  );
  if (!reply.ok) {
    if (reply.kind === "rpc-error") {
      return fail(`server error — ${reply.error}`, "server");
    }
    return reply;
  }
  const extracted = extractToolCallText(reply.result);
  if (!extracted.ok) return extracted;
  return {
    ok: true,
    text: extracted.text,
    ...(extracted.isError ? { isError: true } : {}),
  };
}
