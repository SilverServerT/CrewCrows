/**
 * Pure wire protocol + merge helpers for chat catch-up (offline/missed
 * message sync between peers). No storage or DOM access; safe for tests and
 * shared client code.
 *
 * v1 is text-only: image bytes (`image`), crew-image refs, hotBuild cards and
 * `system` entries are local-only and never transferred by catch-up.
 */

import {
  CHAT_UID_MAX_LENGTH,
  MAX_STORED_PER_CHANNEL,
  isValidChatUid,
  type ChatAgentMeta,
  type ChatEntry,
} from "./chatHistory";

export const CHAT_SYNC_MAX_ENTRIES = 40;
export const CHAT_SYNC_MAX_TEXT = 2000;
export const CHAT_SYNC_MAX_PAYLOAD_CHARS = 24000;
export const CHAT_SYNC_REQUEST_ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;

const FROM_MAX_LENGTH = 80;
const CHANNEL_ID_MAX_LENGTH = 128;
const AGENT_NAME_MAX_LENGTH = 80;
const AGENT_HANDLE_MAX_LENGTH = 80;
const AGENT_MODEL_MAX_LENGTH = 120;

export type CrewChatSyncKind = "request" | "reply";

/** One syncable chat message: text + metadata only, no images/cards. */
export type CrewChatSyncEntry = {
  uid?: string;
  from: string;
  time: number;
  text: string;
  agent?: ChatAgentMeta;
};

/**
 * Catch-up envelope carried over the VDO sendData pipe as `crewChatSync`.
 * Requests omit `entries`; replies always carry `entries` (possibly empty),
 * ordered chronologically ascending (oldest first, newest last).
 */
export type CrewChatSync = {
  v: 1;
  kind: CrewChatSyncKind;
  from: string;
  channelId: string;
  requestId: string;
  ts: number;
  entries?: CrewChatSyncEntry[];
};

export type ChatSyncRequestInput = {
  from: string;
  channelId: string;
  requestId?: string;
  ts?: number;
};

export type ChatSyncReplyInput = {
  from: string;
  channelId: string;
  requestId: string;
  entries: readonly CrewChatSyncEntry[];
  ts?: number;
};

export type ChatSyncLimits = {
  maxEntries?: number;
  maxText?: number;
  maxPayloadChars?: number;
};

export type MergeChatCatchupOptions = {
  max?: number;
};

export type MergeChatCatchupResult = {
  entries: ChatEntry[];
  added: number;
};

export type ChatEntryKeyInput = {
  uid?: string;
  from: string;
  time: number;
  text: string;
  agent?: ChatAgentMeta;
};

let uidCounter = 0;

/** Browser-safe unique id matching the chat uid charset (<= 96 chars). */
export function newChatUid(): string {
  try {
    const c = (
      globalThis as { crypto?: { randomUUID?: () => string } }
    ).crypto;
    if (c && typeof c.randomUUID === "function") {
      const id = c.randomUUID();
      if (isValidChatUid(id)) return id;
    }
  } catch {
    // Fall through to the deterministic-ish fallback below.
  }
  uidCounter = (uidCounter + 1) % 0xffffffff;
  const time = Date.now().toString(36);
  const counter = uidCounter.toString(36);
  const rand = Math.floor(Math.random() * 0xffffffff).toString(36);
  // Base36 time/counter/random plus the prefix are all in the uid charset.
  return `c-${time}-${counter}-${rand}`.slice(0, CHAT_UID_MAX_LENGTH);
}

/** Pure JS stable string hash: two FNV-1a-ish 32-bit lanes -> 16 hex chars. */
function hashString(value: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return (
    h1.toString(16).padStart(8, "0") +
    h2.toString(16).padStart(8, "0")
  );
}

/**
 * Cross-peer dedupe key. Stable uid wins; legacy entries without a valid uid
 * fall back to a deterministic hash of stable fields (from/time/text/agent).
 */
export function chatEntryKey(entry: ChatEntryKeyInput): string {
  if (!entry || typeof entry !== "object") return "legacy:invalid";
  if (isValidChatUid(entry.uid)) return `uid:${entry.uid}`;
  const from = typeof entry.from === "string" ? entry.from : "";
  const time =
    typeof entry.time === "number" && Number.isFinite(entry.time)
      ? entry.time
      : 0;
  const text = typeof entry.text === "string" ? entry.text : "";
  const agent =
    entry.agent && typeof entry.agent === "object" ? entry.agent : undefined;
  const payload = JSON.stringify([
    from,
    time,
    text,
    agent?.name ?? null,
    agent?.handle ?? null,
    agent?.model ?? null,
  ]);
  return `legacy:${hashString(payload)}`;
}

function cleanString(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return "";
  return trimmed;
}

function parseTs(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  const floored = Math.floor(value);
  return floored >= 1 ? floored : undefined;
}

function parseAgentMeta(value: unknown): ChatAgentMeta | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const a = value as Record<string, unknown>;
  const name = cleanString(a.name, AGENT_NAME_MAX_LENGTH);
  if (!name) return undefined;
  const out: ChatAgentMeta = { name };
  const handle = cleanString(a.handle, AGENT_HANDLE_MAX_LENGTH);
  if (handle) out.handle = handle;
  const model = cleanString(a.model, AGENT_MODEL_MAX_LENGTH);
  if (model) out.model = model;
  return out;
}

function parseWireEntry(
  value: unknown,
  maxText: number = CHAT_SYNC_MAX_TEXT,
): CrewChatSyncEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const e = value as Record<string, unknown>;
  if (typeof e.text !== "string") return null;
  const text = e.text.slice(0, maxText);
  if (!text.trim()) return null;
  const from = cleanString(e.from, FROM_MAX_LENGTH);
  if (!from) return null;
  const time = parseTs(e.time);
  if (time === undefined) return null;
  const uid = isValidChatUid(e.uid) ? e.uid : undefined;
  const agent = parseAgentMeta(e.agent);
  return {
    ...(uid ? { uid } : {}),
    from,
    time,
    text,
    ...(agent ? { agent } : {}),
  };
}

function wireEntryChars(entry: CrewChatSyncEntry): number {
  let chars =
    entry.text.length + entry.from.length + (entry.uid?.length ?? 0);
  if (entry.agent) {
    chars +=
      entry.agent.name.length +
      (entry.agent.handle?.length ?? 0) +
      (entry.agent.model?.length ?? 0);
  }
  return chars;
}

function resolveLimit(
  value: unknown,
  fallback: number,
  cap: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.min(cap, Math.max(1, Math.floor(value)));
}

/**
 * Validate/cap a raw entry list, keeping the newest entries (end of array)
 * within both the entry-count cap and the total content-char cap.
 */
function collectBoundedEntries(
  rawEntries: unknown[],
  limits: ChatSyncLimits = {},
): CrewChatSyncEntry[] {
  const maxEntries = resolveLimit(
    limits.maxEntries,
    CHAT_SYNC_MAX_ENTRIES,
    CHAT_SYNC_MAX_ENTRIES,
  );
  const maxText = resolveLimit(
    limits.maxText,
    CHAT_SYNC_MAX_TEXT,
    CHAT_SYNC_MAX_TEXT,
  );
  const maxPayloadChars = resolveLimit(
    limits.maxPayloadChars,
    CHAT_SYNC_MAX_PAYLOAD_CHARS,
    CHAT_SYNC_MAX_PAYLOAD_CHARS,
  );
  const out: CrewChatSyncEntry[] = [];
  let total = 0;
  for (const raw of rawEntries) {
    const entry = parseWireEntry(raw, maxText);
    if (!entry) continue;
    out.push(entry);
    total += wireEntryChars(entry);
    while (out.length > maxEntries || total > maxPayloadChars) {
      const removed = out.shift();
      if (!removed) break;
      total -= wireEntryChars(removed);
    }
  }
  return out;
}

function unwrap(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  for (const wrapper of ["dataReceived", "sendData"] as const) {
    const nested = obj[wrapper];
    if (nested && typeof nested === "object") {
      const inner = (nested as Record<string, unknown>).crewChatSync;
      if (inner !== undefined) return inner;
    }
  }
  if (obj.crewChatSync !== undefined) return obj.crewChatSync;
  return value;
}

export function buildChatSyncRequest(
  input: ChatSyncRequestInput,
): CrewChatSync | null {
  if (!input || typeof input !== "object") return null;
  const from = cleanString(input.from, FROM_MAX_LENGTH);
  if (!from) return null;
  const channelId = cleanString(input.channelId, CHANNEL_ID_MAX_LENGTH);
  if (!channelId) return null;
  const requestId =
    input.requestId === undefined
      ? newChatUid()
      : typeof input.requestId === "string"
        ? input.requestId
        : "";
  if (!CHAT_SYNC_REQUEST_ID_RE.test(requestId)) return null;
  const ts =
    input.ts === undefined ? Date.now() : parseTs(input.ts);
  if (ts === undefined) return null;
  return { v: 1, kind: "request", from, channelId, requestId, ts };
}

export function buildChatSyncReply(
  input: ChatSyncReplyInput,
): CrewChatSync | null {
  if (!input || typeof input !== "object") return null;
  const from = cleanString(input.from, FROM_MAX_LENGTH);
  if (!from) return null;
  const channelId = cleanString(input.channelId, CHANNEL_ID_MAX_LENGTH);
  if (!channelId) return null;
  if (
    typeof input.requestId !== "string" ||
    !CHAT_SYNC_REQUEST_ID_RE.test(input.requestId)
  ) {
    return null;
  }
  const ts =
    input.ts === undefined ? Date.now() : parseTs(input.ts);
  if (ts === undefined) return null;
  if (!Array.isArray(input.entries)) return null;
  const entries = collectBoundedEntries(input.entries);
  return {
    v: 1,
    kind: "reply",
    from,
    channelId,
    requestId: input.requestId,
    ts,
    entries,
  };
}

/**
 * Select the latest syncable text entries for a reply. Skips `system` entries,
 * images/crew-image refs, hotBuild cards and empty text. Preserves uid/from/
 * time/agent; trims text to the max; drops oldest entries until the total
 * content-char budget fits. Output is chronological ascending (newest last).
 */
export function selectChatSyncEntries(
  entries: ChatEntry[],
  limits: ChatSyncLimits = {},
): CrewChatSyncEntry[] {
  if (!Array.isArray(entries)) return [];
  const maxEntries = resolveLimit(
    limits?.maxEntries,
    CHAT_SYNC_MAX_ENTRIES,
    CHAT_SYNC_MAX_ENTRIES,
  );
  const maxText = resolveLimit(
    limits?.maxText,
    CHAT_SYNC_MAX_TEXT,
    CHAT_SYNC_MAX_TEXT,
  );
  const maxPayloadChars = resolveLimit(
    limits?.maxPayloadChars,
    CHAT_SYNC_MAX_PAYLOAD_CHARS,
    CHAT_SYNC_MAX_PAYLOAD_CHARS,
  );
  const wire: CrewChatSyncEntry[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.system === true) continue;
    if (entry.image !== undefined) continue;
    if (entry.hotBuild !== undefined) continue;
    if (typeof entry.text !== "string" || !entry.text.trim()) continue;
    const parsed = parseWireEntry(
      {
        uid: entry.uid,
        from: entry.from,
        time: entry.time,
        text: entry.text.slice(0, maxText),
        agent: entry.agent,
      },
      maxText,
    );
    if (parsed) wire.push(parsed);
  }
  let selected =
    wire.length > maxEntries ? wire.slice(-maxEntries) : wire.slice();
  let total = selected.reduce((n, e) => n + wireEntryChars(e), 0);
  while (selected.length > 0 && total > maxPayloadChars) {
    const removed = selected.shift();
    if (!removed) break;
    total -= wireEntryChars(removed);
  }
  return selected;
}

export function parseCrewChatSync(value: unknown): CrewChatSync | null {
  const entry = unwrap(value);
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const e = entry as Record<string, unknown>;
  if (e.v !== 1) return null;
  if (e.kind !== "request" && e.kind !== "reply") return null;
  const from = cleanString(e.from, FROM_MAX_LENGTH);
  if (!from) return null;
  const channelId = cleanString(e.channelId, CHANNEL_ID_MAX_LENGTH);
  if (!channelId) return null;
  if (
    typeof e.requestId !== "string" ||
    !CHAT_SYNC_REQUEST_ID_RE.test(e.requestId)
  ) {
    return null;
  }
  const ts = parseTs(e.ts);
  if (ts === undefined) return null;
  if (e.kind === "request") {
    return {
      v: 1,
      kind: "request",
      from,
      channelId,
      requestId: e.requestId,
      ts,
    };
  }
  if (!Array.isArray(e.entries)) return null;
  return {
    v: 1,
    kind: "reply",
    from,
    channelId,
    requestId: e.requestId,
    ts,
    entries: collectBoundedEntries(e.entries),
  };
}

/**
 * Merge incoming catch-up wire entries into local history. Dedupes by
 * `chatEntryKey`; local entries always win and are never overwritten. New
 * entries get fresh local ids, `self: false` (never trusted from wire) and no
 * images/cards. Result is sorted by time ascending (tie-break: key, then id)
 * and capped to the latest `max` (default 100).
 */
export function mergeChatCatchup(
  localEntries: ChatEntry[],
  incomingEntries: CrewChatSyncEntry[],
  options: MergeChatCatchupOptions = {},
): MergeChatCatchupResult {
  const local = (Array.isArray(localEntries) ? localEntries : []).filter(
    (e): e is ChatEntry => Boolean(e) && typeof e === "object",
  );
  const incoming = Array.isArray(incomingEntries) ? incomingEntries : [];
  const rawMax =
    options && typeof options === "object" ? options.max : undefined;
  const max =
    typeof rawMax === "number" && Number.isFinite(rawMax) && rawMax >= 1
      ? Math.floor(rawMax)
      : MAX_STORED_PER_CHANNEL;

  const localKeys = new Set<string>();
  let maxId = 0;
  for (const e of local) {
    localKeys.add(chatEntryKey(e));
    if (
      typeof e.id === "number" &&
      Number.isFinite(e.id) &&
      e.id > maxId
    ) {
      maxId = Math.floor(e.id);
    }
  }

  const seen = new Set<string>(localKeys);
  const newEntries: ChatEntry[] = [];
  const newKeys = new Set<string>();
  let nextId = maxId + 1;
  for (const raw of incoming) {
    const parsed = parseWireEntry(raw);
    if (!parsed) continue;
    const key = chatEntryKey(parsed);
    if (seen.has(key)) continue;
    seen.add(key);
    newEntries.push({
      id: nextId,
      text: parsed.text,
      from: parsed.from,
      self: false,
      time: parsed.time,
      ...(parsed.uid ? { uid: parsed.uid } : {}),
      ...(parsed.agent ? { agent: parsed.agent } : {}),
    });
    newKeys.add(key);
    nextId += 1;
  }

  const combined = [...local, ...newEntries];
  combined.sort((a, b) => {
    const ta =
      typeof a.time === "number" && Number.isFinite(a.time) ? a.time : 0;
    const tb =
      typeof b.time === "number" && Number.isFinite(b.time) ? b.time : 0;
    if (ta !== tb) return ta - tb;
    const ka = chatEntryKey(a);
    const kb = chatEntryKey(b);
    if (ka !== kb) return ka < kb ? -1 : 1;
    return (a.id ?? 0) - (b.id ?? 0);
  });
  const capped =
    combined.length > max ? combined.slice(-max) : combined;
  const added = capped.reduce(
    (n, e) => (newKeys.has(chatEntryKey(e)) ? n + 1 : n),
    0,
  );
  return { entries: capped, added };
}
