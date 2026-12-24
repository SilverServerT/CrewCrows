import type { CrewStorage } from "./crews";
import {
  CLAUDE_CODE_MODEL_PATTERN,
  CLAUDE_CODE_URL,
  isClaudeCode,
} from "./claudeCode";
import {
  connectionAuthHeaders,
  templateById,
  type ConnectionTemplate,
} from "./connectionTemplates";
import { mcpHandshake, type StdioToolsFn } from "./mcp";
import {
  classifyModelFree,
  type ModelFreeClass,
  type ModelOption,
} from "./modelPrefs";
export type { ModelFreeClass, ModelOption };
import { offersPictureModel } from "./pictureBots";
import { version as CREW_VERSION } from "../../package.json";

export { connectionAuthHeaders };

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
  "image",
  "tts",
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
  /** On/off switch. false = paused (excluded from shared agents / image gen); absent = on. */
  enabled?: boolean;
  /** Short @mention handle for shared/chat agents (optional; derived from name when absent). */
  agentHandle?: string;
  /** Custom AI agent display name (independent of the connection label in `name`). */
  agentName?: string;
  /** Opt-in to per-connection group sharing (llm/agent only; absent = off). */
  shared?: boolean;
  /** Picture model of a second, owner-only bot on this text connection. */
  imageModel?: string;
  /** Agent replies spoken publicly into the active VDO room (absent = owner-only whisper). */
  publicSpeech?: boolean;
  /**
   * MCP connections only: allow remote shared-agent jobs (other room
   * members) to use this connection's tools/secrets. Absent/false = only
   * local owner-started jobs get this MCP server.
   */
  allowRemoteTools?: boolean;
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
  enabled?: boolean;
  agentHandle?: string;
  agentName?: string;
  imageModel?: string;
  shared?: boolean;
  publicSpeech?: boolean;
  allowRemoteTools?: boolean;
};

export type ConnectionValidation =
  | { ok: true; value: Omit<ConnectionEntry, "id"> }
  | { ok: false; error: string };

export const CONNECTIONS_KEY = "crew.connections.v1";

const NAME_MAX_LENGTH = 60;
export const AGENT_NAME_MAX_LENGTH = 60;
const URL_MAX_LENGTH = 2048;
const NOTE_MAX_LENGTH = 280;
const MODEL_MAX_LENGTH = 128;
const TEMPLATE_ID_MAX_LENGTH = 32;
const TEMPLATE_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const CREW_ID_MAX_LENGTH = 128;
const TAG_MAX_LENGTH = 32;
const TAG_MAX_COUNT = 8;
const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "ws:", "wss:", "stdio:"]);
const STDIO_PREFIX = "stdio://";

/** True when a connection URL represents a local stdio MCP command line. */
export function isStdioUrl(url: string): boolean {
  return typeof url === "string" && /^stdio:\/\//i.test(url.trim());
}

/** The raw command line stored after `stdio://` ("" when not stdio). */
export function stdioCommandFromUrl(url: string): string {
  if (!isStdioUrl(url)) return "";
  return url.trim().slice(STDIO_PREFIX.length).trim();
}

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

function hasControlChars(value: string): boolean {
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code === 127 || code === 0x2028 || code === 0x2029) {
      return true;
    }
  }
  return false;
}

/**
 * Normalize a candidate AI agent display name: trimmed, capped, and free
 * of control characters/newlines. Invalid or empty input returns "".
 * Used both by strict validation and fail-soft stored-entry parsing.
 */
export function normalizeAgentName(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > AGENT_NAME_MAX_LENGTH) return "";
  if (hasControlChars(trimmed)) return "";
  return trimmed;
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
  // Claude Code has no address and is never shared, whatever is stored.
  const claudeCode = isClaudeCode(input);
  const rawUrl = claudeCode
    ? CLAUDE_CODE_URL
    : typeof input.url === "string"
      ? input.url.trim()
      : "";
  if (!rawUrl) return { ok: false, error: "URL is required." };
  if (rawUrl.length > URL_MAX_LENGTH) {
    return { ok: false, error: `URL is too long (max ${URL_MAX_LENGTH}).` };
  }
  let normalizedUrl: string;
  if (claudeCode) {
    normalizedUrl = CLAUDE_CODE_URL;
  } else if (/^stdio:/i.test(rawUrl)) {
    if (!/^stdio:\/\//i.test(rawUrl)) {
      return {
        ok: false,
        error: "stdio commands must start with stdio://.",
      };
    }
    const command = rawUrl.slice(STDIO_PREFIX.length).trim();
    if (!command) {
      return { ok: false, error: "Command line is required after stdio://." };
    }
    // Reject control characters/newlines: command lines are tokenized,
    // never handed to a shell.
    for (const ch of command) {
      const code = ch.charCodeAt(0);
      if (code < 32 || code === 127) {
        return {
          ok: false,
          error: "stdio command can't contain newlines or control characters.",
        };
      }
    }
    normalizedUrl = `${STDIO_PREFIX}${command}`;
  } else {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return { ok: false, error: "That doesn't look like a valid URL." };
    }
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
      return {
        ok: false,
        error:
          "URL must start with http://, https://, ws://, wss://, or stdio://.",
      };
    }
    if (!parsed.hostname) {
      return { ok: false, error: "URL needs a host." };
    }
    if (parsed.username || parsed.password) {
      return {
        ok: false,
        error:
          "URLs with embedded credentials aren't allowed — use a token-free URL.",
      };
    }
    normalizedUrl = parsed.href;
  }

  const note = cleanOptional(input.note, NOTE_MAX_LENGTH, "Note");
  if ("error" in note) return { ok: false, error: note.error };
  const crewId = cleanOptional(input.crewId, CREW_ID_MAX_LENGTH, "Crew link");
  if ("error" in crewId) return { ok: false, error: crewId.error };
  const model = cleanOptional(input.model, MODEL_MAX_LENGTH, "Model");
  if ("error" in model) return { ok: false, error: model.error };

  if (claudeCode && model.value && !CLAUDE_CODE_MODEL_PATTERN.test(model.value)) {
    return {
      ok: false,
      error: "Model: letters, numbers, dots, dashes and underscores only.",
    };
  }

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

  if (input.enabled !== undefined && typeof input.enabled !== "boolean") {
    return { ok: false, error: "Enabled flag is invalid." };
  }
  const enabledOff = input.enabled === false;
  if (input.shared !== undefined && typeof input.shared !== "boolean") {
    return { ok: false, error: "Shared flag is invalid." };
  }
  const sharedOn = input.shared === true;
  if (input.publicSpeech !== undefined && typeof input.publicSpeech !== "boolean") {
    return { ok: false, error: "Public speech flag is invalid." };
  }
  const publicSpeechOn = input.publicSpeech === true;
  if (
    input.allowRemoteTools !== undefined &&
    typeof input.allowRemoteTools !== "boolean"
  ) {
    return { ok: false, error: "Remote MCP sharing flag is invalid." };
  }
  const allowRemoteToolsOn = input.allowRemoteTools === true;
  const picture = cleanOptional(input.imageModel, MODEL_MAX_LENGTH, "Picture model");
  if ("error" in picture) return { ok: false, error: picture.error };
  let agentHandle: string | undefined;
  if (input.agentHandle !== undefined) {
    if (typeof input.agentHandle !== "string") {
      return { ok: false, error: "Short name is invalid." };
    }
    const h = input.agentHandle.trim().toLowerCase();
    if (h) {
      if (h.length > 24 || !/^[a-z0-9][a-z0-9-]*$/.test(h)) {
        return {
          ok: false,
          error: "Short name: lowercase letters, numbers and dashes only (max 24).",
        };
      }
      agentHandle = h;
    }
  }
  let agentName: string | undefined;
  if (input.agentName !== undefined) {
    if (typeof input.agentName !== "string") {
      return { ok: false, error: "AI agent name is invalid." };
    }
    const trimmed = input.agentName.trim();
    if (trimmed) {
      if (trimmed.length > AGENT_NAME_MAX_LENGTH) {
        return {
          ok: false,
          error: `AI agent name is too long (max ${AGENT_NAME_MAX_LENGTH}).`,
        };
      }
      if (hasControlChars(trimmed)) {
        return {
          ok: false,
          error: "AI agent name can't contain newlines or control characters.",
        };
      }
      agentName = trimmed;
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
      kind: claudeCode ? "agent" : input.kind,
      url: normalizedUrl,
      ...(note.value ? { note: note.value } : {}),
      ...(crewId.value ? { crewId: crewId.value } : {}),
      ...(model.value ? { model: model.value } : {}),
      ...(tags ? { tags } : {}),
      ...(templateId ? { templateId } : {}),
      ...(enabledOff ? { enabled: false } : {}),
      ...(agentHandle ? { agentHandle } : {}),
      ...(agentName ? { agentName } : {}),
      ...(sharedOn && !claudeCode ? { shared: true } : {}),
      ...(publicSpeechOn ? { publicSpeech: true } : {}),
      ...(allowRemoteToolsOn ? { allowRemoteTools: true } : {}),
      // Other providers have no picture bot, so nothing is kept for them.
      ...(picture.value && offersPictureModel(templateId)
        ? { imageModel: picture.value }
        : {}),
    },
  };
}

/** On/off switch helper: absent enabled means on. */
export function isConnectionEnabled(
  conn: Pick<ConnectionEntry, "enabled">,
): boolean {
  return conn.enabled !== false;
}

/**
 * SECURITY: remote shared-agent jobs get NO MCP servers by default.
 * Local owner-started jobs can use every enabled MCP connection; remote
 * jobs (and their chain follow-ups, which inherit the same local=false
 * provenance) only see MCP connections the owner explicitly marked
 * `allowRemoteTools: true`.
 */
export function mcpConnectionsForJob(
  connections: ConnectionEntry[],
  isLocalJob: boolean,
): ConnectionEntry[] {
  return (Array.isArray(connections) ? connections : []).filter(
    (c) =>
      Boolean(c) &&
      c.kind === "mcp" &&
      isConnectionEnabled(c) &&
      (isLocalJob || c.allowRemoteTools === true),
  );
}

function duplicateKey(entry: {
  name: string;
  kind: ConnectionKind;
  url: string;
}): string {
  return `${entry.kind}\u0000${entry.url}\u0000${entry.name.toLowerCase()}`;
}

/** Case-insensitive labels a connection answers to: agent display + legacy name. */
function agentIdentityKeys(conn: {
  name: string;
  agentName?: string;
}): string[] {
  const display = (normalizeAgentName(conn.agentName) || conn.name).trim();
  const name = conn.name.trim();
  return [...new Set([display.toLowerCase(), name.toLowerCase()].filter(Boolean))];
}

function hasAgentNameConflict(
  connections: ConnectionEntry[],
  candidate: { name: string; agentName?: string },
  excludeId?: string,
): boolean {
  const candidateKeys = agentIdentityKeys(candidate);
  if (candidateKeys.length === 0) return false;
  const candidateSet = new Set(candidateKeys);
  return connections.some((c) => {
    if (excludeId !== undefined && c.id === excludeId) return false;
    return agentIdentityKeys(c).some((key) => candidateSet.has(key));
  });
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
    enabled: typeof c.enabled === "boolean" ? c.enabled : undefined,
    agentHandle: typeof c.agentHandle === "string" ? c.agentHandle : undefined,
    // A malformed agentName is dropped, never grounds to lose the entry.
    agentName: normalizeAgentName(c.agentName) || undefined,
    shared: typeof c.shared === "boolean" ? c.shared : undefined,
    // A malformed picture model is dropped like a malformed agent name.
    imageModel:
      typeof c.imageModel === "string" &&
      c.imageModel.length <= MODEL_MAX_LENGTH
        ? c.imageModel
        : undefined,
    publicSpeech:
      typeof c.publicSpeech === "boolean" ? c.publicSpeech : undefined,
    allowRemoteTools:
      typeof c.allowRemoteTools === "boolean"
        ? c.allowRemoteTools
        : undefined,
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

export function newConnectionId(existingIds: Iterable<string>): string {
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
  /** An id made earlier with `newConnectionId`, if the form already used one. */
  draftId?: string,
): ConnectionMutation {
  const checked = validateConnection(input);
  if (!checked.ok) return checked;
  const key = duplicateKey(checked.value);
  if (connections.some((c) => duplicateKey(c) === key)) {
    return { ok: false, error: "That connection already exists." };
  }
  if (hasAgentNameConflict(connections, checked.value)) {
    return {
      ok: false,
      error: "Another connection already uses that AI agent name.",
    };
  }
  const connection: ConnectionEntry = {
    id:
      draftId && !connections.some((c) => c.id === draftId)
        ? draftId
        : newConnectionId(connections.map((c) => c.id)),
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
  if (hasAgentNameConflict(connections, checked.value, id)) {
    return {
      ok: false,
      error: "Another connection already uses that AI agent name.",
    };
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
  if (isStdioUrl(url)) return "stdio";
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
      /** Optional honest detail (e.g. MCP handshake/protocol failure text). */
      detail?: string;
    }
  | {
      reachable: false;
      reason: "timeout" | "network";
      latencyMs: number;
      /** Optional plain-language detail overriding the generic reason text. */
      detail?: string;
    };

/** Args for the main-process fetch proxy (electron "net:fetch"). */
export type NetFetchArgs = {
  /** Lets `netFetchCancel` drop this request. */
  requestId?: string;
  url: string;
  method: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  /** "base64" returns binary bodies as bodyBase64 (ComfyUI image view). */
  responseType?: "text" | "base64";
};

export type NetFetchResult = {
  status: number;
  bodyText: string;
  /** Base64-encoded body when responseType === "base64". */
  bodyBase64?: string;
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
  /** Stdio desktop IPC override (tests inject a fake). */
  stdioToolsFn?: StdioToolsFn;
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
  return `${base.origin}/${merged.join("/")}${base.search}`;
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

function isMcpTemplate(template: ConnectionTemplate | null): boolean {
  return Boolean(template && (template.exec === "mcp" || template.kind === "mcp"));
}

export async function probeConnection(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps = {},
): Promise<ConnectionProbe> {
  const now = deps.now ?? (() => Date.now());
  const template = resolveTemplate(entry, deps);
  if (isMcpTemplate(template)) {
    const started = now();
    const result = await mcpHandshake(
      { url: entry.url, templateId: entry.templateId },
      {
        netFetchFn: deps.netFetchFn,
        fetchFn: deps.fetchFn,
        timeoutMs: deps.timeoutMs,
        secret: deps.secret,
        username: deps.username,
        template: template ?? undefined,
        stdioToolsFn: deps.stdioToolsFn,
      },
    );
    const latencyMs = Math.max(0, Math.round(now() - started));
    if (result.ok) {
      return { reachable: true, status: 200, latencyMs };
    }
    if (result.kind === "auth") {
      return {
        reachable: true,
        status: result.status ?? 401,
        latencyMs,
      };
    }
    if (result.kind === "http" || (result.status !== undefined && result.status >= 400)) {
      return {
        reachable: true,
        status: result.status ?? 404,
        latencyMs,
        ...(result.error ? { detail: result.error } : {}),
      };
    }
    if (result.kind === "timeout") {
      return {
        reachable: false,
        reason: "timeout",
        latencyMs,
        ...(result.error ? { detail: result.error } : {}),
      };
    }
    return {
      reachable: false,
      reason: "network",
      latencyMs,
      ...(result.error ? { detail: result.error } : {}),
    };
  }
  const timeoutMs = deps.timeoutMs ?? PROBE_TIMEOUT_MS;
  const started = now();
  let url = entry.url;
  let method: "GET" | "POST" = "GET";
  let headers: Record<string, string> | undefined;
  if (template && template.id !== "custom") {
    url = joinUrlPath(entry.url, template.probe.path);
    method = template.probe.method;
    headers = connectionAuthHeaders(template, deps.secret, deps.username);
    if (method === "POST") {
      headers = {
        ...headers,
        "Content-Type": "application/json",
      };
    }
  }
  try {
    const res = await timedRequest(url, method, headers, undefined, timeoutMs, deps);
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
    if (probe.detail) return probe.detail;
    return probe.reason === "timeout"
      ? "No answer within 6s (timed out) — is it running and on this network?"
      : "Couldn't reach — network, DNS, or the server blocked the request (CORS). For a LAN server, enable CORS on it or use the desktop app.";
  }
  if (probe.status === 401 || probe.status === 403) {
    return `Reachable — auth rejected (HTTP ${probe.status}). Check the credential.`;
  }
  if (probe.status === 404) {
    return (
      probe.detail ??
      "Reachable — nothing answered at that path (HTTP 404). Check the URL (wrong port or path?)."
    );
  }
  if (probe.status === 405) {
    return "Reachable — endpoint answered HTTP 405 (method not allowed for that path). Check the URL/path.";
  }
  if (probe.status === 400) {
    return "Reachable — endpoint answered HTTP 400. That usually means auth was rejected (some providers, e.g. Cloudflare, report auth as 400) or the request shape is off.";
  }
  if (probe.detail) return probe.detail;
  return `Reachable · HTTP ${probe.status} · ${probe.latencyMs}ms`;
}

export type FetchModelsResult =
  | { ok: true; models: string[] }
  | { ok: false; error: string };

const FETCH_MODELS_CAP = 500;

export function parseModelList(bodyText: string): string[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return null;
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (value: unknown) => {
    if (typeof value !== "string") return;
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  // Top-level array: GitHub Models /catalog/models and similar catalogs
  // return [{ id }] or [{ name }] (bare strings tolerated too).
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (typeof item === "string") {
        push(item);
      } else if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        push(typeof rec.id === "string" && rec.id.trim() ? rec.id : rec.name);
      }
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  // Ollama native: { models: [{ name, ... }] }
  if (Array.isArray(obj.models)) {
    for (const item of obj.models) {
      if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        push(typeof rec.name === "string" && rec.name.trim() ? rec.name : rec.id);
      } else if (typeof item === "string") {
        push(item);
      }
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  // Cloudflare Workers AI model search: { result: [{ name, id, ... }] }
  // (prefer `name`, e.g. "@cf/meta/llama-3.1-8b-instruct").
  if (Array.isArray(obj.result)) {
    for (const item of obj.result) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      push(typeof rec.name === "string" && rec.name.trim() ? rec.name : rec.id);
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
  // ElevenLabs voices: { voices: [{ voice_id, name, ... }] } — the
  // Model field stores the voice_id used by /v1/text-to-speech.
  if (Array.isArray(obj.voices)) {
    for (const item of obj.voices) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      push(
        typeof rec.voice_id === "string" && rec.voice_id.trim()
          ? rec.voice_id
          : rec.id,
      );
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  // Some catalogs wrap the array as { models: [{ id }] } (already
  // handled above) or { items: [...] }; keep the shape strict otherwise.
  return null;
}

/**
 * Fetch the model list for a template (Ollama `/api/tags`, OpenAI-compat
 * / Anthropic `/v1/models`). Errors are classified honestly by prefix:
 * `auth rejected …`, `timeout …`, `network …`, `bad shape …`.
 */
function pricingFreeClass(rec: Record<string, unknown>): ModelFreeClass | null {
  const pricing = rec.pricing;
  if (!pricing || typeof pricing !== "object" || Array.isArray(pricing)) {
    return null;
  }
  let sawNumber = false;
  for (const value of Object.values(pricing as Record<string, unknown>)) {
    if (typeof value !== "number" && typeof value !== "string") continue;
    const n = Number(value);
    if (!Number.isFinite(n)) continue;
    sawNumber = true;
    if (n !== 0) return "paid";
  }
  return sawNumber ? "free" : null;
}

/**
 * Like parseModelList but returns {id, free} options. OpenRouter-style
 * pricing objects mark zero-cost models free; otherwise provider
 * template heuristics classify the model.
 */
export function parseModelOptions(
  bodyText: string,
  templateId?: string | null,
): ModelOption[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return null;
  }
  const out: ModelOption[] = [];
  const seen = new Set<string>();
  const push = (
    rawId: unknown,
    rec?: Record<string, unknown>,
    rawLabel?: unknown,
  ) => {
    if (typeof rawId !== "string") return;
    const id = rawId.trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    const priced = rec ? pricingFreeClass(rec) : null;
    const label =
      typeof rawLabel === "string" && rawLabel.trim()
        ? rawLabel.trim()
        : undefined;
    out.push({
      id,
      free: priced ?? classifyModelFree(id, templateId),
      ...(label ? { label } : {}),
    });
  };
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (typeof item === "string") {
        push(item);
      } else if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        push(
          typeof rec.id === "string" && rec.id.trim() ? rec.id : rec.name,
          rec,
        );
      }
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  // ElevenLabs voices: { voices: [{ voice_id, name, ... }] }.
  if (Array.isArray(obj.voices)) {
    for (const item of obj.voices) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      push(
        typeof rec.voice_id === "string" && rec.voice_id.trim()
          ? rec.voice_id
          : rec.id,
        rec,
        rec.name,
      );
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  if (Array.isArray(obj.models)) {
    for (const item of obj.models) {
      if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        push(
          typeof rec.name === "string" && rec.name.trim() ? rec.name : rec.id,
          rec,
        );
      } else if (typeof item === "string") {
        push(item);
      }
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  if (Array.isArray(obj.result)) {
    for (const item of obj.result) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      push(
        typeof rec.name === "string" && rec.name.trim() ? rec.name : rec.id,
        rec,
      );
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  if (Array.isArray(obj.data)) {
    for (const item of obj.data) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const provider =
        typeof rec.providerID === "string" ? rec.providerID.trim() : "";
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      if (provider && id) push(`${provider}/${id}`, rec);
      else push(rec.id, rec);
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  return null;
}

export type FetchModelOptionsResult =
  | { ok: true; models: ModelOption[] }
  | { ok: false; error: string };

/**
 * Fetch the model list for a template (Ollama /api/tags, OpenAI-compat,
 * Anthropic, Cloudflare model search, OpenRouter pricing). Each option
 * carries a free/paid/unknown classification.
 */
export async function fetchModelOptions(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps & { modelsPath?: string } = {},
): Promise<FetchModelOptionsResult> {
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
  const models = parseModelOptions(res.bodyText, template?.id ?? null);
  if (!models) {
    return {
      ok: false,
      error: "bad shape — couldn't read a model list from that response.",
    };
  }
  return { ok: true, models };
}

/**
 * Fetch just model ids for a template. Errors are classified honestly by
 * prefix: `auth rejected …`, `timeout …`, `network …`, `bad shape …`.
 */
export async function fetchModels(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps & { modelsPath?: string } = {},
): Promise<FetchModelsResult> {
  const result = await fetchModelOptions(entry, deps);
  if (!result.ok) return result;
  return { ok: true, models: result.models.map((m) => m.id) };
}

export type VoiceOption = { id: string; name: string };
export type FetchVoicesResult =
  | { ok: true; voices: VoiceOption[] }
  | { ok: false; error: string };

/**
 * Fetch provider "voice" choices (ElevenLabs `/v1/voices`) with display
 * names. The stored Model field still holds the voice id.
 */
export async function fetchVoiceOptions(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps & { modelsPath?: string } = {},
): Promise<FetchVoicesResult> {
  const result = await fetchModelOptions(entry, deps);
  if (!result.ok) return result;
  return {
    ok: true,
    voices: result.models.map((m) => ({
      id: m.id,
      name: m.label ?? m.id,
    })),
  };
}

export type OllamaModelInfo = {
  id: string;
  capabilities: string[];
};

export type FetchOllamaModelInfoResult =
  | { ok: true; models: OllamaModelInfo[] }
  | { ok: false; error: string };

/** Parse Ollama `/api/tags` including each model's capabilities (vision, …). */
export function parseOllamaModelInfo(
  bodyText: string,
): OllamaModelInfo[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const models = (parsed as { models?: unknown }).models;
  if (!Array.isArray(models)) return null;
  const out: OllamaModelInfo[] = [];
  const seen = new Set<string>();
  for (const item of models) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id =
      typeof rec.name === "string" && rec.name.trim()
        ? rec.name.trim()
        : typeof rec.model === "string" && rec.model.trim()
          ? rec.model.trim()
          : "";
    if (!id || seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    const rawCaps = rec.capabilities;
    const capabilities = Array.isArray(rawCaps)
      ? rawCaps
          .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
          .map((c) => c.trim().toLowerCase())
      : [];
    out.push({ id, capabilities });
    if (out.length >= FETCH_MODELS_CAP) break;
  }
  return out;
}

/** Fetch Ollama `/api/tags` with capabilities (vision etc.) for the picker. */
export async function fetchOllamaModelInfo(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps & { modelsPath?: string } = {},
): Promise<FetchOllamaModelInfoResult> {
  const template = resolveTemplate(entry, deps);
  const modelsPath = deps.modelsPath ?? template?.modelsPath ?? "/api/tags";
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
  const models = parseOllamaModelInfo(res.bodyText);
  if (!models) {
    return {
      ok: false,
      error: "bad shape — couldn't read a model list from that response.",
    };
  }
  return { ok: true, models };
}

export const OLLAMA_LOAD_TIMEOUT_MS = 180_000;

export type WarmOllamaResult = { ok: true } | { ok: false; error: string };

/**
 * Load an Ollama model into memory (POST /api/generate with an empty
 * prompt + keep_alive) so the next chat reply doesn't hit a cold start.
 */
export async function warmOllamaModel(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  model: string,
  deps: ProbeConnectionDeps = {},
): Promise<WarmOllamaResult> {
  const name = (model ?? "").trim();
  if (!name) return { ok: false, error: "No model selected." };
  const url = joinUrlPath(entry.url, "/api/generate");
  const timeoutMs = deps.timeoutMs ?? OLLAMA_LOAD_TIMEOUT_MS;
  let res: RawResponse;
  try {
    res = await timedRequest(
      url,
      "POST",
      { "content-type": "application/json" },
      JSON.stringify({
        model: name,
        prompt: "",
        stream: false,
        keep_alive: "10m",
      }),
      timeoutMs,
      deps,
    );
  } catch (err) {
    if (isAbortError(err)) {
      return { ok: false, error: "timeout — model still loading." };
    }
    return { ok: false, error: "network — couldn't reach Ollama." };
  }
  if (res.status < 200 || res.status >= 300) {
    let detail = "";
    try {
      const parsed = JSON.parse(res.bodyText) as { error?: unknown };
      if (typeof parsed.error === "string") detail = parsed.error.trim();
    } catch {
      // ignore non-JSON body
    }
    return {
      ok: false,
      error: detail
        ? `Ollama: ${detail.slice(0, 200)}`
        : `Ollama answered HTTP ${res.status}.`,
    };
  }
  return { ok: true };
}
