import type { CrewStorage } from "./crews";
import {
  templateById,
  type ConnectionTemplate,
} from "./connectionTemplates";
import { version as CREW_VERSION } from "../../package.json";

/**
 * Device-level connections list: user-saved service endpoints (web/API/
 * websocket/bot) with an optional link to one of this device's crews.
 * Purely local data — Crew works fully standalone; connections are
 * only ever pushed out by an explicit manual export (copy). The one
 * network touch is probeConnection, and only from an explicit Test
 * click in Settings — never on load, never polled. Stored in
 * localStorage; nothing is baked into the binary.
 */

export const CONNECTION_KINDS = [
  "web",
  "api",
  "ws",
  "bot",
  "llm",
  "agent",
  "mcp",
] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

export type ConnectionEntry = {
  id: string;
  name: string;
  kind: ConnectionKind;
  url: string;
  note?: string;
  crewId?: string;
  model?: string;
  tags?: string[];
  /** Chosen provider template id (src/lib/connectionTemplates.ts). Non-secret; never exported. */
  templateId?: string;
};

export type ConnectionInput = {
  name: string;
  kind: ConnectionKind;
  url: string;
  note?: string;
  crewId?: string;
  model?: string;
  tags?: string[];
  templateId?: string;
};

export type ConnectionValidation =
  | { ok: true; value: Omit<ConnectionEntry, "id"> }
  | { ok: false; error: string };

export const CONNECTIONS_KEY = "crew.connections.v1";

const NAME_MAX_LENGTH = 60;
const URL_MAX_LENGTH = 2048;
const NOTE_MAX_LENGTH = 280;
const MODEL_MAX_LENGTH = 128;
const TEMPLATE_ID_MAX_LENGTH = 32;
const TEMPLATE_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const CREW_ID_MAX_LENGTH = 128;
const TAG_MAX_LENGTH = 32;
const TAG_MAX_COUNT = 8;
const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "ws:", "wss:"]);

function defaultStorage(): CrewStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function cleanOptional(
  value: string | undefined,
  maxLength: number,
  label: string,
): { value?: string } | { error: string } {
  if (value === undefined) return {};
  if (typeof value !== "string") return { error: `${label} is invalid.` };
  const trimmed = value.trim();
  if (!trimmed) return {};
  if (trimmed.length > maxLength) {
    return { error: `${label} is too long (max ${maxLength}).` };
  }
  return { value: trimmed };
}

/**
 * Validate + normalize a connection entry (without id). URLs must be
 * http/https/ws/wss with a host and no embedded credentials.
 */
export function validateConnection(input: ConnectionInput): ConnectionValidation {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Connection details are missing." };
  }
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) return { ok: false, error: "Name is required." };
  if (name.length > NAME_MAX_LENGTH) {
    return { ok: false, error: `Name is too long (max ${NAME_MAX_LENGTH}).` };
  }
  if (!(CONNECTION_KINDS as readonly string[]).includes(input.kind)) {
    return { ok: false, error: "Pick a connection kind." };
  }
  const rawUrl = typeof input.url === "string" ? input.url.trim() : "";
  if (!rawUrl) return { ok: false, error: "URL is required." };
  if (rawUrl.length > URL_MAX_LENGTH) {
    return { ok: false, error: `URL is too long (max ${URL_MAX_LENGTH}).` };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: "That doesn't look like a valid URL." };
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return {
      ok: false,
      error: "URL must start with http://, https://, ws://, or wss://.",
    };
  }
  if (!parsed.hostname) {
    return { ok: false, error: "URL needs a host." };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: "URLs with embedded credentials aren't allowed — use a token-free URL.",
    };
  }

  const note = cleanOptional(input.note, NOTE_MAX_LENGTH, "Note");
  if ("error" in note) return { ok: false, error: note.error };
  const crewId = cleanOptional(input.crewId, CREW_ID_MAX_LENGTH, "Crew link");
  if ("error" in crewId) return { ok: false, error: crewId.error };
  const model = cleanOptional(input.model, MODEL_MAX_LENGTH, "Model");
  if ("error" in model) return { ok: false, error: model.error };

  let templateId: string | undefined;
  if (input.templateId !== undefined) {
    if (typeof input.templateId !== "string") {
      return { ok: false, error: "Provider is invalid." };
    }
    const trimmed = input.templateId.trim();
    if (trimmed) {
      if (
        trimmed.length > TEMPLATE_ID_MAX_LENGTH ||
        !TEMPLATE_ID_PATTERN.test(trimmed)
      ) {
        return { ok: false, error: "Provider is invalid." };
      }
      templateId = trimmed;
    }
  }

  let tags: string[] | undefined;
  if (input.tags !== undefined) {
    if (!Array.isArray(input.tags)) {
      return { ok: false, error: "Tags are invalid." };
    }
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const tag of input.tags) {
      if (typeof tag !== "string") continue;
      const trimmed = tag.trim();
      if (!trimmed) continue;
      if (trimmed.length > TAG_MAX_LENGTH) {
        return { ok: false, error: `A tag is too long (max ${TAG_MAX_LENGTH}).` };
      }
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cleaned.push(trimmed);
    }
    if (cleaned.length > TAG_MAX_COUNT) {
      return { ok: false, error: `Too many tags (max ${TAG_MAX_COUNT}).` };
    }
    if (cleaned.length > 0) tags = cleaned;
  }

  return {
    ok: true,
    value: {
      name,
      kind: input.kind,
      url: parsed.href,
      ...(note.value ? { note: note.value } : {}),
      ...(crewId.value ? { crewId: crewId.value } : {}),
      ...(model.value ? { model: model.value } : {}),
      ...(tags ? { tags } : {}),
      ...(templateId ? { templateId } : {}),
    },
  };
}

function duplicateKey(entry: {
  name: string;
  kind: ConnectionKind;
  url: string;
}): string {
  return `${entry.kind}\u0000${entry.url}\u0000${entry.name.toLowerCase()}`;
}

function parseStoredConnection(value: unknown): ConnectionEntry | null {
  if (!value || typeof value !== "object") return null;
  const c = value as Record<string, unknown>;
  if (typeof c.id !== "string" || !c.id) return null;
  // A malformed templateId is dropped, never grounds to lose the entry.
  const storedTemplateId =
    typeof c.templateId === "string" &&
    c.templateId.length <= TEMPLATE_ID_MAX_LENGTH &&
    TEMPLATE_ID_PATTERN.test(c.templateId)
      ? c.templateId
      : undefined;
  const checked = validateConnection({
    name: c.name as string,
    kind: c.kind as ConnectionKind,
    url: c.url as string,
    note: c.note as string | undefined,
    crewId: c.crewId as string | undefined,
    model: c.model as string | undefined,
    tags: Array.isArray(c.tags) ? (c.tags as string[]) : undefined,
    templateId: storedTemplateId,
  });
  if (!checked.ok) return null;
  return { id: c.id, ...checked.value };
}

export function loadConnections(
  storage: CrewStorage | null = defaultStorage(),
): ConnectionEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(CONNECTIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seenIds = new Set<string>();
    const seenKeys = new Set<string>();
    const out: ConnectionEntry[] = [];
    for (const entry of parsed) {
      const conn = parseStoredConnection(entry);
      if (!conn || seenIds.has(conn.id)) continue;
      const key = duplicateKey(conn);
      if (seenKeys.has(key)) continue;
      seenIds.add(conn.id);
      seenKeys.add(key);
      out.push(conn);
    }
    return out;
  } catch {
    return [];
  }
}

export function saveConnections(
  connections: ConnectionEntry[],
  storage: CrewStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(CONNECTIONS_KEY, JSON.stringify(connections));
  } catch {
    // Persistence is best-effort.
  }
}

const RANDOM_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

function newConnectionId(existingIds: Iterable<string>): string {
  const taken = new Set(existingIds);
  for (;;) {
    const bytes = new Uint8Array(10);
    if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    const id =
      "conn-" +
      [...bytes].map((b) => RANDOM_ALPHABET[b % RANDOM_ALPHABET.length]).join("");
    if (!taken.has(id)) return id;
  }
}

export type ConnectionMutation =
  | { ok: true; connections: ConnectionEntry[]; connection: ConnectionEntry }
  | { ok: false; error: string };

export function addConnection(
  connections: ConnectionEntry[],
  input: ConnectionInput,
): ConnectionMutation {
  const checked = validateConnection(input);
  if (!checked.ok) return checked;
  const key = duplicateKey(checked.value);
  if (connections.some((c) => duplicateKey(c) === key)) {
    return { ok: false, error: "That connection already exists." };
  }
  const connection: ConnectionEntry = {
    id: newConnectionId(connections.map((c) => c.id)),
    ...checked.value,
  };
  return { ok: true, connections: [...connections, connection], connection };
}

export function updateConnection(
  connections: ConnectionEntry[],
  id: string,
  input: ConnectionInput,
): ConnectionMutation {
  const existing = connections.find((c) => c.id === id);
  if (!existing) return { ok: false, error: "Connection not found." };
  const checked = validateConnection(input);
  if (!checked.ok) return checked;
  const key = duplicateKey(checked.value);
  if (
    connections.some((c) => c.id !== id && duplicateKey(c) === key)
  ) {
    return { ok: false, error: "That connection already exists." };
  }
  const connection: ConnectionEntry = { id, ...checked.value };
  return {
    ok: true,
    connections: connections.map((c) => (c.id === id ? connection : c)),
    connection,
  };
}

export function removeConnection(
  connections: ConnectionEntry[],
  id: string,
): ConnectionEntry[] {
  return connections.filter((c) => c.id !== id);
}

/** URL scheme without the colon (`https`, `ws`, …), or "" if unparseable. */
export function connectionScheme(url: string): string {
  try {
    return new URL(url).protocol.replace(/:$/, "");
  } catch {
    return "";
  }
}

/**
 * Manual export shape consumed verbatim by external tooling:
 * `{label, kind, base_url, scheme, crew_version}` plus
 * `crew_id`/`model`/`note` only when set. Key order is part of
 * the format. `crew_version` (this app's package version) lets
 * registries warn on version mismatches; consumers tolerate
 * unknown fields.
 */
export function connectionToBridgeExport(
  connection: ConnectionEntry,
): Record<string, string> {
  const out: Record<string, string> = {
    label: connection.name,
    kind: connection.kind,
    base_url: connection.url,
    scheme: connectionScheme(connection.url),
    crew_version: CREW_VERSION,
  };
  if (connection.crewId) out.crew_id = connection.crewId;
  if (connection.model) out.model = connection.model;
  if (connection.note) out.note = connection.note;
  return out;
}

export function connectionToBridgeJson(connection: ConnectionEntry): string {
  return JSON.stringify(connectionToBridgeExport(connection));
}

// ---------------------------------------------------------------------------
// Manual probe + model fetch: only ever run from an explicit Test /
// Fetch-models click in Settings. With no template/secret this is the
// original plain GET {url} (credentials:"omit", 6s timeout). With a
// template it probes base+template.probe.path with the template's auth
// headers (secret supplied by the caller at click time from
// connectionSecrets — never stored on the entry, never exported).
// Reachability only — any HTTP status means the endpoint answered;
// callers render the status honestly via probeSummary. Never called
// on load, never polled, never in exports.
//
// Transport: when no fetchFn/netFetchFn is injected and the desktop
// bridge (`window.crewDesktop.netFetch`, electron/main.cjs "net:fetch")
// exists, requests go through the main process — CORS-proof, unlike a
// renderer fetch against LAN servers. Browser/dev builds fall back
// to a direct renderer fetch.
// ---------------------------------------------------------------------------

export type ConnectionProbe =
  | {
      reachable: true;
      status: number;
      latencyMs: number;
    }
  | {
      reachable: false;
      reason: "timeout" | "network";
      latencyMs: number;
    };

/** Args for the main-process fetch proxy (electron "net:fetch"). */
export type NetFetchArgs = {
  url: string;
  method: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
};

export type NetFetchResult = {
  status: number;
  bodyText: string;
  truncated?: boolean;
  /** Safe response-header subset from the main-process proxy. */
  headers?: Record<string, string>;
};

export type NetFetchFn = (args: NetFetchArgs) => Promise<NetFetchResult>;

export type ProbeConnectionDeps = {
  fetchFn?: typeof fetch;
  /** Main-process proxy transport (tests inject a fake). */
  netFetchFn?: NetFetchFn;
  now?: () => number;
  timeoutMs?: number;
  /** Secret for this call only (from connectionSecrets at click time). */
  secret?: string;
  /** Basic username override (defaults per template, e.g. "opencode"). */
  username?: string;
  /** Resolved template; defaults to templateById(entry.templateId). */
  template?: ConnectionTemplate | null;
};

export const PROBE_TIMEOUT_MS = 6000;
export const FETCH_MODELS_TIMEOUT_MS = 15000;

/**
 * Join a base URL with a template path, de-duplicating the overlap:
 * base ".../v1" + path "/v1/models" → ".../v1/models"; base origin
 * only + "/v1/models" → origin + "/v1/models". An empty path returns
 * the base unchanged (MCP endpoints are probed as-is).
 */
export function joinUrlPath(baseUrl: string, path: string): string {
  if (!path) return baseUrl;
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return `${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
  }
  const probePath = path.startsWith("/") ? path : `/${path}`;
  const baseSegs = base.pathname.split("/").filter(Boolean);
  const probeSegs = probePath.split("/").filter(Boolean);
  let overlap = 0;
  const maxOverlap = Math.min(baseSegs.length, probeSegs.length);
  for (let k = maxOverlap; k > 0; k -= 1) {
    const suffix = baseSegs.slice(baseSegs.length - k);
    const prefix = probeSegs.slice(0, k);
    if (suffix.every((seg, i) => seg === prefix[i])) {
      overlap = k;
      break;
    }
  }
  const merged = [
    ...baseSegs.slice(0, baseSegs.length - overlap),
    ...probeSegs,
  ];
  return `${base.origin}/${merged.join("/")}`;
}

function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Auth headers for a template + secret. Anthropic's apiKey template
 * also carries `anthropic-version` (required by GET /v1/models).
 * No secret → no credential header (Anthropic version still sent;
 * harmless and keeps the probe shape honest).
 */
export function connectionAuthHeaders(
  template: ConnectionTemplate,
  secret?: string,
  username?: string,
): Record<string, string> {
  const value = typeof secret === "string" ? secret.trim() : "";
  const headers: Record<string, string> = {};
  if (template.id === "anthropic") {
    headers["anthropic-version"] = "2023-06-01";
  }
  if (!value) return headers;
  switch (template.auth.type) {
    case "bearer":
      headers.Authorization = `Bearer ${value}`;
      break;
    case "apiKey":
      headers["x-api-key"] = value;
      break;
    case "basic": {
      const user =
        (typeof username === "string" ? username.trim() : "") ||
        template.auth.basicUser ||
        "opencode";
      headers.Authorization = `Basic ${base64Utf8(`${user}:${value}`)}`;
      break;
    }
    default:
      break;
  }
  return headers;
}

function resolveTemplate(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps,
): ConnectionTemplate | null {
  if (deps.template !== undefined) return deps.template;
  return templateById(entry.templateId);
}

function bridgeNetFetch(): NetFetchFn | undefined {
  try {
    const win = (
      globalThis as unknown as {
        window?: { crewDesktop?: { netFetch?: unknown } };
      }
    ).window;
    const fn = win?.crewDesktop?.netFetch;
    return typeof fn === "function" ? (fn as NetFetchFn) : undefined;
  } catch {
    return undefined;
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

type RawResponse = { status: number; bodyText: string };

async function timedRequest(
  url: string,
  method: "GET" | "POST",
  headers: Record<string, string> | undefined,
  body: string | undefined,
  timeoutMs: number,
  deps: ProbeConnectionDeps,
): Promise<RawResponse> {
  const netFetchFn = deps.netFetchFn ?? (!deps.fetchFn ? bridgeNetFetch() : undefined);
  if (netFetchFn) {
    // The proxy enforces its own cap; race our probe timeout on top
    // so a hung main-process call still reads as a timeout here.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        netFetchFn({
          url,
          method,
          ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
          ...(body !== undefined ? { body } : {}),
          timeoutMs,
        }).then((res) => ({
          status: res.status,
          bodyText: typeof res.bodyText === "string" ? res.bodyText : "",
        })),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new DOMException("aborted", "AbortError")),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  const fetchFn = deps.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method,
      ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
      ...(body !== undefined ? { body } : {}),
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
    return { status: res.status, bodyText };
  } finally {
    clearTimeout(timer);
  }
}

function mcpInitializeBody(): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "crew-ai-crows", version: CREW_VERSION },
    },
  });
}

export async function probeConnection(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps = {},
): Promise<ConnectionProbe> {
  const now = deps.now ?? (() => Date.now());
  const timeoutMs = deps.timeoutMs ?? PROBE_TIMEOUT_MS;
  const started = now();
  const template = resolveTemplate(entry, deps);
  let url = entry.url;
  let method: "GET" | "POST" = "GET";
  let headers: Record<string, string> | undefined;
  let body: string | undefined;
  if (template && template.id !== "custom") {
    url = joinUrlPath(entry.url, template.probe.path);
    method = template.probe.method;
    headers = connectionAuthHeaders(template, deps.secret, deps.username);
    if (method === "POST") {
      body = mcpInitializeBody();
      headers = {
        ...headers,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      };
    }
  }
  try {
    const res = await timedRequest(url, method, headers, body, timeoutMs, deps);
    return {
      reachable: true,
      status: res.status,
      latencyMs: Math.max(0, Math.round(now() - started)),
    };
  } catch (err) {
    const latencyMs = Math.max(0, Math.round(now() - started));
    if (isAbortError(err)) {
      return { reachable: false, reason: "timeout", latencyMs };
    }
    return { reachable: false, reason: "network", latencyMs };
  }
}

/** Honest one-line rendering of a probe result (shared by Settings UIs). */
export function probeSummary(probe: ConnectionProbe): string {
  if (!probe.reachable) {
    return probe.reason === "timeout"
      ? "No answer within 6s (timed out) — is it running and on this network?"
      : "Couldn't reach — network, DNS, or the server blocked the request (CORS). For a LAN server, enable CORS on it or use the desktop app.";
  }
  if (probe.status === 401 || probe.status === 403) {
    return `Reachable — auth rejected (HTTP ${probe.status}). Check the credential.`;
  }
  if (probe.status === 404) {
    return "Reachable — nothing answered at that path (HTTP 404). Check the URL (wrong port or path?).";
  }
  return `Reachable · HTTP ${probe.status} · ${probe.latencyMs}ms`;
}

export type FetchModelsResult =
  | { ok: true; models: string[] }
  | { ok: false; error: string };

const FETCH_MODELS_CAP = 500;

function parseModelList(bodyText: string): string[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (value: unknown) => {
    if (typeof value !== "string") return;
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  // Ollama native: { models: [{ name, ... }] }
  if (Array.isArray(obj.models)) {
    for (const item of obj.models) {
      if (item && typeof item === "object") {
        push((item as Record<string, unknown>).name);
      }
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  // OpenAI-compat / Anthropic: { data: [{ id }] }; OpenCode v2 items
  // carry { providerID, id } — surface "providerID/id".
  if (Array.isArray(obj.data)) {
    for (const item of obj.data) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const provider =
        typeof rec.providerID === "string" ? rec.providerID.trim() : "";
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      if (provider && id) push(`${provider}/${id}`);
      else push(rec.id);
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  return null;
}

/**
 * Fetch the model list for a template (Ollama `/api/tags`, OpenAI-compat
 * / Anthropic `/v1/models`). Errors are classified honestly by prefix:
 * `auth rejected …`, `timeout …`, `network …`, `bad shape …`.
 */
export async function fetchModels(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps & { modelsPath?: string } = {},
): Promise<FetchModelsResult> {
  const template = resolveTemplate(entry, deps);
  const modelsPath = deps.modelsPath ?? template?.modelsPath;
  if (!modelsPath) {
    return {
      ok: false,
      error: "bad shape: this provider doesn't publish a model list — type the model name.",
    };
  }
  const url = joinUrlPath(entry.url, modelsPath);
  const headers = template
    ? connectionAuthHeaders(template, deps.secret, deps.username)
    : undefined;
  const timeoutMs = deps.timeoutMs ?? FETCH_MODELS_TIMEOUT_MS;
  let res: RawResponse;
  try {
    res = await timedRequest(url, "GET", headers, undefined, timeoutMs, deps);
  } catch (err) {
    if (isAbortError(err)) {
      return { ok: false, error: "timeout — no answer within 15s." };
    }
    return {
      ok: false,
      error: "network — couldn't reach the server (DNS, connection, or CORS).",
    };
  }
  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      error: `auth rejected (HTTP ${res.status}) — check the credential.`,
    };
  }
  if (res.status < 200 || res.status >= 300) {
    return { ok: false, error: `server answered HTTP ${res.status}.` };
  }
  const models = parseModelList(res.bodyText);
  if (!models) {
    return {
      ok: false,
      error: "bad shape — couldn't read a model list from that response.",
    };
  }
  return { ok: true, models };
}
