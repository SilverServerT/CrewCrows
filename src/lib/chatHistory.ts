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
  /**
   * Hotload announcement card (crewHotBuild envelope, constructed
   * locally on receipt). Small bounded strings persist fine; the card
   * never carries a URL or path.
   */
  hotBuild?: HotBuildCard;
  /** AI agent attribution: `from` is the owner name, this is the agent. */
  agent?: ChatAgentMeta;
};

export const CHAT_HISTORY_KEY = "crew.chatHistory.v1";
export const MAX_STORED_PER_CHANNEL = 100;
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

function isValidEntry(value: unknown): value is ChatEntry {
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
        (["prompt", "connection", "model"] as const).every((k) => {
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
        .filter(isValidEntry)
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

export function saveChatHistory(
  channelId: string,
  entries: ChatEntry[],
  storage: ChatStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const all = loadAllChatHistory(storage);
    const storable = entries
      .filter(
        (e) => !e.image || isValidStoredImage(e.image),
      )
      .slice(-MAX_STORED_PER_CHANNEL);
    if (storable.length === 0) delete all[channelId];
    else all[channelId] = storable;
    storage.setItem(CHAT_HISTORY_KEY, JSON.stringify(all));
  } catch {
    // Quota or parse failures are non-fatal: history is best-effort.
  }
}
