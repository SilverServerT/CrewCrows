/** Persistent per-channel chat history in localStorage. */

import { isValidHotBuildCard, type HotBuildCard } from "./hotload";

export type { HotBuildCard } from "./hotload";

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

/** Where a chat image was pushed in a Build Room's git repo. */
export type ChatImageRepoPush = {
  /** Repo-relative path (e.g. `.crewcrows/images/logo-1a2b3c4d.webp`). */
  path: string;
  /** Branch the image was committed/pushed on. */
  branch: string;
  /** Short commit hash when available. */
  commit?: string;
  /** Remote name (e.g. `origin`). */
  remote?: string;
  pushedAt: number;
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
  /** Git push metadata for a Build Room image (set after Push to repo). */
  imageRepo?: ChatImageRepoPush;
  /**
   * Hotload announcement card (crewHotBuild envelope, constructed
   * locally on receipt). Small bounded strings persist fine; the card
   * never carries a URL or path.
   */
  hotBuild?: HotBuildCard;
  /** AI agent attribution: `from` is the owner name, this is the agent. */
  agent?: ChatAgentMeta;
  /** Globally unique stable message id used for cross-device catch-up dedupe. */
  uid?: string;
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

export function isValidChatImageRepoPush(value: unknown): value is ChatImageRepoPush {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const p = typeof v.path === "string" ? v.path.trim() : "";
  if (
    !p ||
    p.length > 400 ||
    p.startsWith("/") ||
    /[\0\r\n\\]/.test(p) ||
    p.split("/").some((part) => !part || part === "." || part === "..")
  ) {
    return false;
  }
  const b = typeof v.branch === "string" ? v.branch.trim() : "";
  if (!b || b.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(b) || b.includes("..")) {
    return false;
  }
  if (v.commit !== undefined && (typeof v.commit !== "string" || !/^[0-9a-f]{4,64}$/i.test(v.commit))) return false;
  if (v.remote !== undefined && (typeof v.remote !== "string" || !v.remote || v.remote.length > 64)) return false;
  return typeof v.pushedAt === "number" && Number.isFinite(v.pushedAt);
}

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
    (e.hotBuild === undefined || isValidHotBuildCard(e.hotBuild)) &&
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
  const out: ChatEntry = { ...(value as ChatEntry) };
  if (isLegacyAgentErrorEntry(out)) return null;
  if (out.imageRepo !== undefined && !isValidChatImageRepoPush(out.imageRepo)) {
    delete out.imageRepo;
  }
  if (!isValidChatUid(e.uid)) delete out.uid;
  if (e.system !== true) delete out.system;
  if (e.private !== true) delete out.private;
  return out;
}

function sanitizeEntry(entry: ChatEntry): ChatEntry | null {
  if (isLegacyAgentErrorEntry(entry)) return null;
  const out: ChatEntry = { ...entry };
  if (out.imageRepo !== undefined && !isValidChatImageRepoPush(out.imageRepo)) {
    delete out.imageRepo;
  }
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

/** Write, and when storage is full drop the oldest half of the largest room. */
function writeWithRoom(
  all: Record<string, ChatEntry[]>,
  storage: ChatStorage,
): void {
  let kept = all;
  for (;;) {
    try {
      storage.setItem(CHAT_HISTORY_KEY, JSON.stringify(kept));
      return;
    } catch (error) {
      const [largest] = Object.entries(kept)
        .filter(([, entries]) => entries.length > 1)
        .map(([id, entries]) => ({ id, size: JSON.stringify(entries).length }))
        .sort((a, b) => b.size - a.size);
      if (!largest) throw error;
      const entries = kept[largest.id] ?? [];
      kept = {
        ...kept,
        [largest.id]: entries.slice(Math.ceil(entries.length / 2)),
      };
    }
  }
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
    writeWithRoom(all, storage);
  } catch {
    // Quota or parse failures are non-fatal: history is best-effort.
  }
}
