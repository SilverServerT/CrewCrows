import type { CrewStorage } from "./crews";
import {
  CLAUDE_CODE_MODEL_PATTERN,
  CLAUDE_CODE_URL,
  isClaudeCode,
  isOwnerOnlyConnection,
} from "./claudeCode";
import { FREE_VOICE_URL, isFreeVoice } from "./freeVoice";
import {
  offersPictureModel,
} from "./connectionTemplates";
import { version as CREW_VERSION } from "../../package.json";

export { connectionAuthHeaders } from "./connectionTemplates";
export type { ModelFreeClass, ModelOption } from "./modelPrefs";
export type { NetFetchArgs, NetFetchFn, NetFetchResult } from "./netBridge";
// Asking a service for its state, models or voices. Callers keep this address.
export {
  type ConnectionProbe,
  type ProbeConnectionDeps,
  PROBE_TIMEOUT_MS,
  FETCH_MODELS_TIMEOUT_MS,
  joinUrlPath,
  probeConnection,
  probeSummary,
  type FetchModelsResult,
  parseModelList,
  parseModelOptions,
  type FetchModelOptionsResult,
  fetchModelOptions,
  fetchModels,
  type VoiceOption,
  type FetchVoicesResult,
  fetchVoiceOptions,
  type OllamaModelInfo,
  type FetchOllamaModelInfoResult,
  parseOllamaModelInfo,
  fetchOllamaModelInfo,
  OLLAMA_LOAD_TIMEOUT_MS,
  type WarmOllamaResult,
  warmOllamaModel,
} from "./connectionProbe";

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
  /** MCP connections only: ask the owner before an agent uses a tool. */
  askBeforeTools?: boolean;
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
  askBeforeTools?: boolean;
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
  // These run on this computer and have no address.
  const claudeCode = isClaudeCode(input);
  const localUrl = claudeCode
    ? CLAUDE_CODE_URL
    : isFreeVoice(input)
      ? FREE_VOICE_URL
      : null;
  const rawUrl = localUrl
    ? localUrl
    : typeof input.url === "string"
      ? input.url.trim()
      : "";
  if (!rawUrl) return { ok: false, error: "URL is required." };
  if (rawUrl.length > URL_MAX_LENGTH) {
    return { ok: false, error: `URL is too long (max ${URL_MAX_LENGTH}).` };
  }
  let normalizedUrl: string;
  if (localUrl) {
    normalizedUrl = localUrl;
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
  if (
    input.askBeforeTools !== undefined &&
    typeof input.askBeforeTools !== "boolean"
  ) {
    return { ok: false, error: "Ask before tools flag is invalid." };
  }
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
      ...(sharedOn && !isOwnerOnlyConnection(input) ? { shared: true } : {}),
      ...(publicSpeechOn ? { publicSpeech: true } : {}),
      ...(allowRemoteToolsOn ? { allowRemoteTools: true } : {}),
      ...(input.askBeforeTools ? { askBeforeTools: true } : {}),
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
 * jobs only see MCP connections the owner explicitly marked
 * `allowRemoteTools: true`, and not one linked to another crew.
 */
export function mcpConnectionsForJob(
  connections: ConnectionEntry[],
  isLocalJob: boolean,
  crewId: string,
): ConnectionEntry[] {
  return (Array.isArray(connections) ? connections : []).filter(
    (c) =>
      Boolean(c) &&
      c.kind === "mcp" &&
      isConnectionEnabled(c) &&
      (isLocalJob ||
        (c.allowRemoteTools === true && (!c.crewId || c.crewId === crewId))),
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
    // A damaged value asks: the owner may have wanted that.
    askBeforeTools:
      c.askBeforeTools === undefined ? undefined : c.askBeforeTools !== false,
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
