/**
 * Device-local chat read state + unread/mention computation.
 *
 * Stored under `crew.chatRead.v1` as `{ [crewId]: { [channelId]: lastReadAtMs } }`.
 * Read state is device-local only (never synced or announced); unread counts are
 * derived from persisted chat history entries newer than `lastReadAtMs`.
 */

import { peerTime } from "./peerTime";
import type { ChatEntry } from "./chatHistory";

export const CHAT_READ_KEY = "crew.chatRead.v1";

export type ChatReadState = Record<string, Record<string, number>>;

export type ChannelUnread = {
  count: number;
  mentions: number;
};

export type ChatReadStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

function defaultStorage(): ChatReadStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function isSafeKey(key: string): boolean {
  return (
    key.length > 0 &&
    key !== "__proto__" &&
    key !== "constructor" &&
    key !== "prototype"
  );
}

function parseReadTimestamp(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const floored = Math.floor(value);
  return floored > 0 ? floored : null;
}

/** Validate/cap an arbitrary parsed read-state blob; invalid entries drop. */
export function sanitizeChatReadState(value: unknown): ChatReadState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: ChatReadState = {};
  for (const [crewId, channels] of Object.entries(
    value as Record<string, unknown>,
  )) {
    if (!isSafeKey(crewId) || crewId.length > 200) continue;
    if (!channels || typeof channels !== "object" || Array.isArray(channels)) {
      continue;
    }
    const cleanChannels: Record<string, number> = {};
    for (const [channelId, rawTs] of Object.entries(
      channels as Record<string, unknown>,
    )) {
      if (!isSafeKey(channelId) || channelId.length > 200) continue;
      const ts = parseReadTimestamp(rawTs);
      if (ts !== null) cleanChannels[channelId] = ts;
    }
    if (Object.keys(cleanChannels).length > 0) {
      out[crewId] = cleanChannels;
    }
  }
  return out;
}

export function loadChatReadState(
  storage: ChatReadStorage | null = defaultStorage(),
): ChatReadState {
  if (!storage) return {};
  try {
    const raw = storage.getItem(CHAT_READ_KEY);
    if (!raw) return {};
    return sanitizeChatReadState(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveChatReadState(
  state: ChatReadState,
  storage: ChatReadStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(CHAT_READ_KEY, JSON.stringify(sanitizeChatReadState(state)));
  } catch {
    // Quota or parse failures are non-fatal: read state is best-effort.
  }
}

export function getLastReadAt(
  state: ChatReadState,
  crewId: string,
  channelId: string,
): number {
  const value = state?.[crewId]?.[channelId];
  return parseReadTimestamp(value) ?? 0;
}

/**
 * Advance a channel's last-read timestamp monotonically (immutable update;
 * returns the same object when nothing changed).
 */
export function markChannelRead(
  state: ChatReadState,
  crewId: string,
  channelId: string,
  at: number = Date.now(),
): ChatReadState {
  if (!isSafeKey(crewId) || !isSafeKey(channelId)) return state;
  const ts = parseReadTimestamp(at);
  if (ts === null) return state;
  const current = getLastReadAt(state, crewId, channelId);
  if (ts <= current) return state;
  return {
    ...state,
    [crewId]: {
      ...(state[crewId] ?? {}),
      [channelId]: ts,
    },
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * True when `text` contains an `@displayName` mention (case-insensitive,
 * token-bounded so `@Alexa` never matches self `Alex`).
 */
export function isMentioned(
  text: string,
  selfName: string | null | undefined,
): boolean {
  if (typeof text !== "string" || !text.includes("@")) return false;
  const name = typeof selfName === "string" ? selfName.trim() : "";
  if (!name) return false;
  const re = new RegExp(
    `(^|[^A-Za-z0-9_])@${escapeRegExp(name)}(?![A-Za-z0-9_])`,
    "iu",
  );
  return re.test(text);
}

/** Unread count + mention count for one channel's entries. */
export function unreadInfoForEntries(
  entries: readonly ChatEntry[] | null | undefined,
  lastReadAt: number,
  selfName?: string | null,
): ChannelUnread {
  const last =
    typeof lastReadAt === "number" && Number.isFinite(lastReadAt) && lastReadAt > 0
      ? Math.floor(lastReadAt)
      : 0;
  const selfKey = (selfName ?? "").trim().toLowerCase();
  let count = 0;
  let mentions = 0;
  for (const entry of entries ?? []) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.system === true) continue;
    // The owner's own AIs post under the owner's name, but are news to them.
    const byAi = Boolean(entry.agent || entry.aiImage);
    if (entry.self === true && !byAi) continue;
    const time =
      typeof entry.time === "number" && Number.isFinite(entry.time)
        ? entry.time
        : 0;
    // A time in the future would stay unread for ever.
    if (time <= last || peerTime(time) === undefined) continue;
    if (
      !byAi &&
      selfKey &&
      typeof entry.from === "string" &&
      entry.from.trim().toLowerCase() === selfKey
    ) {
      // Caught-up entries from our own display name always arrive self:false;
      // they are still our own messages, never unread.
      continue;
    }
    count += 1;
    if (typeof entry.text === "string" && isMentioned(entry.text, selfName)) {
      mentions += 1;
    }
  }
  return { count, mentions };
}

/** Per-channel unread info from a map of channelId -> chat history entries. */
export function computeUnreadByChannel(
  historiesByChannel: Record<string, ChatEntry[]>,
  readStateForCrew: Record<string, number> | undefined,
  selfName?: string | null,
): Record<string, ChannelUnread> {
  const out: Record<string, ChannelUnread> = {};
  for (const [channelId, entries] of Object.entries(historiesByChannel ?? {})) {
    if (!isSafeKey(channelId)) continue;
    const rawLast = readStateForCrew?.[channelId];
    const last =
      typeof rawLast === "number" && Number.isFinite(rawLast) && rawLast > 0
        ? Math.floor(rawLast)
        : 0;
    out[channelId] = unreadInfoForEntries(entries, last, selfName);
  }
  return out;
}

export function sumUnread(
  byChannel: Record<string, ChannelUnread> | null | undefined,
): ChannelUnread {
  let count = 0;
  let mentions = 0;
  for (const info of Object.values(byChannel ?? {})) {
    if (!info || typeof info !== "object") continue;
    if (typeof info.count === "number" && info.count > 0) count += info.count;
    if (typeof info.mentions === "number" && info.mentions > 0) {
      mentions += info.mentions;
    }
  }
  return { count, mentions };
}
