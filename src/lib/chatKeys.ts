/** How two stored chat rows are recognised as the same message. */

import { isValidChatUid, type ChatAgentMeta, type ChatEntry } from "./chatHistory";

/** Catch-up cuts longer texts to this length. */
export const CHAT_SYNC_MAX_TEXT = 2000;

export type ChatEntryKeyInput = {
  uid?: string;
  from: string;
  time: number;
  text: string;
  agent?: ChatAgentMeta;
};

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

/**
 * Every device stores an agent answer from the same result, under a uid of its
 * own. Its owner, time, agent and text say it is one message. No id a peer
 * chooses takes part. Null: not an agent row.
 */
export function agentAnswerKey(
  entry: Partial<Pick<ChatEntry, "from" | "time" | "text" | "agent">>,
): string | null {
  const name = entry.agent?.name;
  if (typeof name !== "string" || typeof entry.text !== "string") return null;
  return JSON.stringify([
    String(entry.from ?? "").trim(),
    Math.floor(Number(entry.time) || 0),
    name.trim(),
    entry.text.slice(0, CHAT_SYNC_MAX_TEXT),
  ]);
}
