/**
 * Crew-native conversation router: one place decides whether/who answers a
 * human chat message. Pure + deterministic (no I/O) so it is easy to test
 * and to evolve (default agent, follow-up window, chains).
 *
 * Rules (P1):
 * - Only human text is routable; agent-generated/system messages are ignored.
 * - Explicit @mentions are exclusive: only the mentioned agents answer.
 *   Aliases (full name + short handle) match case-insensitively, longest
 *   first; mention tokens are stripped from the prompt (intro prompt when
 *   nothing remains). A message whose only explicit @mention matches no
 *   known agent never falls back to a default/follow-up agent.
 * - No mention = quiet by default. An optional follow-up target (recently
 *   answered agent in this channel, within AGENT_FOLLOWUP_WINDOW_MS) or a
 *   room default agent may answer plain follow-ups; never a broadcast.
 * - Mentioned agents that are offline are not dispatched; they are reported
 *   in `offline` so the UI can tell the user why nobody answered.
 */

import { matchAgentAliases } from "./mentions";

export const AGENT_FOLLOWUP_WINDOW_MS = 2 * 60_000;
export const AGENT_INTRO_PROMPT =
  "Say hi and briefly describe what you can do.";

export type RoutableAgent = {
  /** Canonical agent/connection name. */
  agent: string;
  /** Short @mention handle. */
  handle: string;
  /** False when paused/missing key/model or peer announcement is stale. */
  online?: boolean;
  local?: boolean;
};

export type RouteMessageInput = {
  text: string;
  agents: RoutableAgent[];
  /** Agent-authored/system text — never routed (loop guard). */
  fromAgent?: boolean;
  /** Optional room default agent (plain messages without mentions). */
  defaultAgent?: string;
  /** Optional follow-up target within the follow-up window. */
  followUpAgent?: string;
};

export type AgentRouteReason =
  | "explicit"
  | "follow-up"
  | "default-agent"
  | "quiet"
  | "empty"
  | "agent-message"
  | "unknown-mention"
  | "offline";

export type AgentRouteResult = {
  /** Canonical agent names to dispatch (mention order). */
  targets: string[];
  /** Message text with matched @mentions stripped (or intro prompt). */
  prompt: string;
  reason: AgentRouteReason;
  /** Explicitly mentioned agents that are offline (not dispatched). */
  offline: string[];
};

/** Any explicit `@token` at start or after whitespace (not emails). */
function hasExplicitAtToken(text: string): boolean {
  return /(?:^|\s)@[A-Za-z0-9]/.test(text);
}

const FOLLOWUP_START_RE =
  /^(?:and|but|so|then|what about|how about|why|how|can|could|it|that|they|this|yes|no\b|ok|more|continue|go on|explain|elaborate)\b/i;

/**
 * A plain (unmentioned) message only continues to the last answering agent
 * when it reads like a follow-up: a question or a continuation opener, and
 * reasonably short. Random channel chatter stays quiet.
 */
export function isFollowUpText(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 300) return false;
  if (/[?]\s*$/.test(t)) return true;
  return FOLLOWUP_START_RE.test(t);
}

export function routeChatMessage(input: RouteMessageInput): AgentRouteResult {
  const text = (input.text ?? "").trim();
  if (!text) {
    return { targets: [], prompt: "", reason: "empty", offline: [] };
  }
  if (input.fromAgent) {
    return { targets: [], prompt: text, reason: "agent-message", offline: [] };
  }

  // Dedupe known agents by canonical name (first wins).
  const byName = new Map<string, RoutableAgent>();
  for (const raw of input.agents ?? []) {
    const agent = typeof raw?.agent === "string" ? raw.agent.trim() : "";
    const handle = typeof raw?.handle === "string" ? raw.handle.trim() : "";
    if (!agent || !handle) continue;
    const key = agent.toLowerCase();
    if (byName.has(key)) continue;
    byName.set(key, { ...raw, agent, handle });
  }

  const mention = matchAgentAliases(
    text,
    [...byName.values()].map((a) => ({
      id: a.agent,
      aliases: [a.agent, a.handle],
    })),
  );

  if (mention.ids.length > 0) {
    const targets: string[] = [];
    const offline: string[] = [];
    for (const id of mention.ids) {
      const a = byName.get(id.toLowerCase());
      if (!a) continue;
      if (a.online === false) offline.push(a.agent);
      else targets.push(a.agent);
    }
    return {
      targets,
      prompt: mention.prompt || AGENT_INTRO_PROMPT,
      reason: targets.length === 0 && offline.length > 0 ? "offline" : "explicit",
      offline,
    };
  }

  // No known agent matched, but an explicit @token exists: unknown addressee.
  // Never fall back to a default/follow-up agent here.
  if (hasExplicitAtToken(text)) {
    return { targets: [], prompt: text, reason: "unknown-mention", offline: [] };
  }

  const online = (name?: string): RoutableAgent | undefined => {
    if (!name) return undefined;
    const a = byName.get(name.trim().toLowerCase());
    return a && a.online !== false ? a : undefined;
  };

  const follow = isFollowUpText(text) ? online(input.followUpAgent) : undefined;
  if (follow) {
    return { targets: [follow.agent], prompt: text, reason: "follow-up", offline: [] };
  }
  const fallback = online(input.defaultAgent);
  if (fallback) {
    return {
      targets: [fallback.agent],
      prompt: text,
      reason: "default-agent",
      offline: [],
    };
  }
  return { targets: [], prompt: text, reason: "quiet", offline: [] };
}
