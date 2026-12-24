import type { ChatEntry } from "./chatHistory";
import { hotBuildKey } from "./hotload";

/** Panel-wide state that a chat row may depend on. */
export type ChatRowContext = {
  canSpeak: boolean;
  speakingMessageId?: number | null;
  canPush: boolean;
  pushingImageId: number | null;
  hotBuildState?: Record<string, string>;
};

/** The part of that state one row shows. Primitives only, so memo works. */
export type ChatRowState = {
  speech: "off" | "ready" | "speaking";
  push: "off" | "ready" | "busy" | "blocked";
  hotState?: string;
};

function speechState(message: ChatEntry, ctx: ChatRowContext) {
  const speakable =
    ctx.canSpeak && !message.system && !message.hotBuild && message.text?.trim();
  if (!speakable) return "off";
  return ctx.speakingMessageId === message.id ? "speaking" : "ready";
}

function pushState(message: ChatEntry, ctx: ChatRowContext) {
  if (!ctx.canPush || !message.image) return "off";
  if (ctx.pushingImageId === null) return "ready";
  return ctx.pushingImageId === message.id ? "busy" : "blocked";
}

export function chatRowState(
  message: ChatEntry,
  ctx: ChatRowContext,
): ChatRowState {
  const { hotBuild } = message;
  return {
    speech: speechState(message, ctx),
    push: pushState(message, ctx),
    hotState: hotBuild
      ? ctx.hotBuildState?.[hotBuildKey(hotBuild.from, hotBuild.topic)]
      : undefined,
  };
}
