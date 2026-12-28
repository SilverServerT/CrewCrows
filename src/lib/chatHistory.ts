/** Persistent per-channel chat history in localStorage. */

import { chatSaveStatus } from "./chatSaveStatus";

export type ChatAgentMeta = {
  /** Agent/connection label that produced the reply. */
  name: string;
  handle?: string;
  model?: string;
};

export type ChatAiImageMeta = {
  prompt?: string;
  connection?: string;
  model?: string;
  /** The picture bot's short @name. */
  handle?: string;
};

export type ChatEntry = {
  id: number;
  text: string;
  from: string;
  self: boolean;
  time: number;
  image?: string;
  imageName?: string;
  /** AI-generated image attribution (owner name stays in `from`). */
  aiImage?: ChatAiImageMeta;
  /** AI agent attribution: `from` is the owner name, this is the agent. */
  agent?: ChatAgentMeta;
  /** Globally unique stable message id used for cross-device catch-up dedupe. */
  uid?: string;
  /** Local only: whose copy of the chat an old message came from. */
  via?: string;
  /** Local only: an agent answer that catch-up may have shortened. */
  cut?: boolean;
  /** True for system lines (e.g. join notices); omitted otherwise. */
  system?: boolean;
  /** A command for one's own agent, or its answer: never leaves this device. */
  private?: boolean;
};

export const CHAT_HISTORY_KEY = "crew.chatHistory.v1";
export const MAX_STORED_PER_CHANNEL = 100;
export const CHAT_UID_MAX_LENGTH = 96;
export const CHAT_UID_RE = /^[A-Za-z0-9._:-]+$/;

export function isValidChatUid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= CHAT_UID_MAX_LENGTH &&
    CHAT_UID_RE.test(value)
  );
}

/** Images larger than this (data URL chars) stay session-only. */
export const MAX_STORED_IMAGE_CHARS = 60_000;
const CHAT_IMAGE_REF_RE =
  /^crew-image:\/\/local\/[a-f0-9]{64}\.(?:jpg|png|webp)$/;

export function isValidStoredImage(src: unknown): src is string {
  if (typeof src !== "string") return false;
  if (CHAT_IMAGE_REF_RE.test(src)) return true;
  return (
    src.startsWith("data:image/") && src.length <= MAX_STORED_IMAGE_CHARS
  );
}

export type ChatStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
};

function defaultStorage(): ChatStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function isBaseEntryValid(value: unknown): value is ChatEntry {
  if (!value || typeof value !== "object") return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e.id === "number" &&
    typeof e.text === "string" &&
    typeof e.from === "string" &&
    typeof e.self === "boolean" &&
    typeof e.time === "number" &&
    (e.image === undefined || isValidStoredImage(e.image)) &&
    (e.imageName === undefined || typeof e.imageName === "string") &&
    (e.aiImage === undefined ||
      (Boolean(e.aiImage) &&
        typeof e.aiImage === "object" &&
        (["prompt", "connection", "model", "handle"] as const).every((k) => {
          const v = (e.aiImage as Record<string, unknown>)[k];
          return v === undefined || typeof v === "string";
        }))) &&
    (e.agent === undefined ||
      (Boolean(e.agent) &&
        typeof e.agent === "object" &&
        typeof (e.agent as Record<string, unknown>).name === "string" &&
        ((e.agent as Record<string, unknown>).handle === undefined ||
          typeof (e.agent as Record<string, unknown>).handle === "string") &&
        ((e.agent as Record<string, unknown>).model === undefined ||
          typeof (e.agent as Record<string, unknown>).model === "string")))
  );
}

/**
 * Old builds posted failed agent jobs into chat as `Agent error: …` lines
 * attributed to the agent. Those statuses must not appear in chat; hide
 * them on load and strip them on save (new failures never enter chat).
 */
export function isLegacyAgentErrorEntry(
  entry: Pick<ChatEntry, "text" | "self" | "agent">,
): boolean {
  return (
    entry.self !== true &&
    Boolean(entry.agent) &&
    typeof entry.text === "string" &&
    entry.text.startsWith("Agent error: ")
  );
}

/**
 * Parse a stored entry, tolerating invalid optional uid/system fields by
 * dropping them rather than discarding the whole message (legacy entries
 * without uid/system stay valid).
 */
function parseEntry(value: unknown): ChatEntry | null {
  if (!isBaseEntryValid(value)) return null;
  const e = value as Record<string, unknown>;
  // Version 1.28 and older stored where a picture was pushed to git, and cards
  // for live builds. The picture stays; a card becomes a notice with its text.
  const { hotBuild, imageRepo: _pushed, ...kept } = e;
  const out = { ...kept, ...(hotBuild ? { system: true } : {}) } as ChatEntry;
  if (isLegacyAgentErrorEntry(out)) return null;
  if (!isValidChatUid(e.uid)) delete out.uid;
  if (out.system !== true) delete out.system;
  if (e.private !== true) delete out.private;
  if (typeof e.via !== "string") delete out.via;
  return out;
}

function sanitizeEntry(entry: ChatEntry): ChatEntry | null {
  if (isLegacyAgentErrorEntry(entry)) return null;
  const out: ChatEntry = { ...entry };
  if (!isValidChatUid(out.uid)) delete out.uid;
  if (out.system !== true) delete out.system;
  if (out.private !== true) delete out.private;
  return out;
}

export function loadAllChatHistory(
  storage: ChatStorage | null = defaultStorage(),
): Record<string, ChatEntry[]> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(CHAT_HISTORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, ChatEntry[]> = {};
    for (const [channelId, entries] of Object.entries(parsed)) {
      if (!Array.isArray(entries)) continue;
      // Cap on load too: a stored blob from an older/tampered version must
      // not resurrect more than MAX_STORED_PER_CHANNEL into the UI.
      out[channelId] = entries
        .map(parseEntry)
        .filter((e): e is ChatEntry => e !== null)
        .slice(-MAX_STORED_PER_CHANNEL);
    }
    return out;
  } catch {
    return {};
  }
}

export function loadChatHistory(
  channelId: string,
  storage: ChatStorage | null = defaultStorage(),
): ChatEntry[] {
  return loadAllChatHistory(storage)[channelId] ?? [];
}

/** Highest entry id in use: `lastUsed`, or a higher one in `entries`. */
export function lastChatEntryId(lastUsed: number, entries: ChatEntry[]): number {
  return entries.reduce(
    (max, e) => (Number.isSafeInteger(e.id) && e.id > max ? e.id : max),
    lastUsed,
  );
}

/**
 * Id for a new entry in the channel that holds `entries`. Ids identify the
 * entry in later updates, so they must be new to the stored history, which
 * may hold higher ids than this session has used.
 */
export function nextChatEntryId(lastUsed: number, entries: ChatEntry[]): number {
  return lastChatEntryId(lastUsed, entries) + 1;
}

/** Drop one channel's persisted history (e.g. when the room is deleted). */
export function clearChatHistory(
  channelId: string,
  storage: ChatStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const all = loadAllChatHistory(storage);
    if (!(channelId in all)) return;
    delete all[channelId];
    storage.setItem(CHAT_HISTORY_KEY, JSON.stringify(all));
  } catch {
    // Quota or parse failures are non-fatal: history is best-effort.
  }
}

const savedListeners = new Set<(channelId: string) => void>();

/** Called with the key of a history after each save that worked. */
export function onChatSaved(listener: (channelId: string) => void): () => void {
  savedListeners.add(listener);
  return () => void savedListeners.delete(listener);
}

export function saveChatHistory(
  channelId: string,
  entries: ChatEntry[],
  storage: ChatStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const all = loadAllChatHistory(storage);
    const storable = entries
      .map(sanitizeEntry)
      .filter(
        (e): e is ChatEntry =>
          e !== null && (!e.image || isValidStoredImage(e.image)),
      )
      .slice(-MAX_STORED_PER_CHANNEL);
    if (storable.length === 0) delete all[channelId];
    else all[channelId] = storable;
    storage.setItem(CHAT_HISTORY_KEY, JSON.stringify(all));
    chatSaveStatus.report(true);
    savedListeners.forEach((listener) => listener(channelId));
  } catch {
    // Usually full storage. What was saved before stays; the owner is told.
    chatSaveStatus.report(false);
  }
}
