import type { CrewStorage } from "./crews";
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
};

export type ConnectionInput = {
  name: string;
  kind: ConnectionKind;
  url: string;
  note?: string;
  crewId?: string;
  model?: string;
  tags?: string[];
};

export type ConnectionValidation =
  | { ok: true; value: Omit<ConnectionEntry, "id"> }
  | { ok: false; error: string };

export const CONNECTIONS_KEY = "crew.connections.v1";

const NAME_MAX_LENGTH = 60;
const URL_MAX_LENGTH = 2048;
const NOTE_MAX_LENGTH = 280;
const MODEL_MAX_LENGTH = 80;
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
  const checked = validateConnection({
    name: c.name as string,
    kind: c.kind as ConnectionKind,
    url: c.url as string,
    note: c.note as string | undefined,
    crewId: c.crewId as string | undefined,
    model: c.model as string | undefined,
    tags: Array.isArray(c.tags) ? (c.tags as string[]) : undefined,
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
// Manual probe (Phase 2): only ever runs from an explicit Test click in
// Settings. Plain GET, no credentials/cookies/headers beyond defaults,
// short timeout. Reachability only — any HTTP status means the endpoint
// answered; callers render the status honestly. Never called on load,
// never polled, never in exports.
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

export type ProbeConnectionDeps = {
  fetchFn?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
};

export const PROBE_TIMEOUT_MS = 6000;

export async function probeConnection(
  entry: Pick<ConnectionEntry, "url">,
  deps: ProbeConnectionDeps = {},
): Promise<ConnectionProbe> {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? (() => Date.now());
  const timeoutMs = deps.timeoutMs ?? PROBE_TIMEOUT_MS;
  const started = now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(entry.url, {
      method: "GET",
      credentials: "omit",
      signal: controller.signal,
    });
    return {
      reachable: true,
      status: res.status,
      latencyMs: Math.max(0, Math.round(now() - started)),
    };
  } catch (err) {
    const latencyMs = Math.max(0, Math.round(now() - started));
    if (err instanceof DOMException && err.name === "AbortError") {
      return { reachable: false, reason: "timeout", latencyMs };
    }
    if (
      typeof err === "object" &&
      err !== null &&
      (err as { name?: unknown }).name === "AbortError"
    ) {
      return { reachable: false, reason: "timeout", latencyMs };
    }
    return { reachable: false, reason: "network", latencyMs };
  } finally {
    clearTimeout(timer);
  }
}
