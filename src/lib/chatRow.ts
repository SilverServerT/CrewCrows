import type { ChatEntry } from "./chatHistory";

/** Panel-wide state that a chat row may depend on. */
export type ChatRowContext = {
  canSpeak: boolean;
  speakingMessageId?: number | null;
};

/** The part of that state one row shows. Primitives only, so memo works. */
export type ChatRowState = {
  speech: "off" | "ready" | "speaking";
};

export function chatRowState(
  message: ChatEntry,
  ctx: ChatRowContext,
): ChatRowState {
  const speakable = ctx.canSpeak && !message.system && message.text?.trim();
  if (!speakable) return { speech: "off" };
  return {
    speech: ctx.speakingMessageId === message.id ? "speaking" : "ready",
  };
}
