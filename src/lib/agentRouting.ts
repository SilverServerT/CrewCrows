/**
 * Crew-native conversation router: one place decides whether/who answers a
 * human chat message. Pure + deterministic (no I/O).
 *
 * Owner-aware identity: every member can expose their own connections, so
 * two people may both have "Cloudflare Workers AI" / @cloudflare-workers-ai.
 * Agents are identified by (owner, agent). Aliases = full name, short handle,
 * plus owner-qualified `handle@Owner` / `name@Owner` forms. When a mention
 * maps to several owners: the sender's own agent wins; otherwise a unique
 * online match wins; otherwise the mention is ambiguous and nobody answers
 * (the UI tells the user to qualify it as `@handle@Owner`).
 *
 * Rules (P1):
 * - Only human text is routable; agent-generated/system messages are ignored.
 * - Explicit @mentions are exclusive: only the matched agents answer.
 *   Mentions that only open the message are stripped from the prompt (intro
 *   prompt when nothing remains); with a mention inside the text ("then tell
 *   @coder") the prompt is the message as typed.
 *   An explicit @token matching no known agent never falls back.
 * - No mention = quiet by default. An optional follow-up target (recently
 *   answered agent in this channel, within AGENT_FOLLOWUP_WINDOW_MS) for
 *   question/continuation messages, or a room default agent, may answer;
 *   never a broadcast. Follow-up/default targets may carry an owner, in
 *   which case only that owner's same-named agent matches.
 * - Mentioned agents that are offline are not dispatched; reported in
 *   `offline` so the UI can explain why nobody answered.
 */

export const AGENT_FOLLOWUP_WINDOW_MS = 2 * 60_000;
export const AGENT_INTRO_PROMPT =
  "Say hi and briefly describe what you can do.";

export type RoutableAgent = {
  /** Canonical agent/connection name. */
  agent: string;
  /** Short @mention handle. */
  handle: string;
  /** Older short names that still reach this agent. */
  aliases?: string[];
  /** Display name of the device/member that owns this agent. */
  owner?: string;
  /** False when paused/missing key/model or peer announcement is stale. */
  online?: boolean;
  local?: boolean;
};

export type RoutedAgentTarget = {
  /** Canonical agent/connection name. */
  agent: string;
  /** Owner display name to route the job to (undefined = any/legacy). */
  owner?: string;
};

/** Agent identity reference for follow-up/default targets. */
export type AgentIdentityRef = string | { agent: string; owner?: string };

export type RouteMessageInput = {
  text: string;
  agents: RoutableAgent[];
  /** Display name of the human sender (prefers their own agent on ties). */
  senderName?: string;
  /** Agent-authored/system text — never routed (loop guard). */
  fromAgent?: boolean;
  /** Optional room default agent (plain messages without mentions). */
  defaultAgent?: AgentIdentityRef;
  /** Optional follow-up target within the follow-up window. */
  followUpAgent?: AgentIdentityRef;
};

export type AgentRouteReason =
  | "explicit"
  | "follow-up"
  | "default-agent"
  | "quiet"
  | "empty"
  | "agent-message"
  | "unknown-mention"
  | "ambiguous-mention"
  | "offline";

export type AgentRouteResult = {
  /** Agents to dispatch (mention order). */
  targets: RoutedAgentTarget[];
  /** Message text without its opening @mentions (or intro prompt). */
  prompt: string;
  reason: AgentRouteReason;
  /** Explicitly mentioned agents that are offline (not dispatched). */
  offline: string[];
};

/** Drop the known @mentions a message opens with. `aliases`: longest first. */
function withoutOpeningMentions(text: string, aliases: string[]): string {
  const opening = new RegExp(
    `^(?:\\s*@(?:${aliases.map(escapeRegExp).join("|")})(?=$|[\\s,.;:!?]))+`,
    "i",
  );
  return text.replace(opening, "");
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Any explicit `@token` at start or after whitespace (not emails). */
function hasExplicitAtToken(text: string): boolean {
  return /(?:^|\s)@[A-Za-z0-9]/.test(text);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

function ownerKey(owner: string | undefined): string {
  return (owner ?? "").trim().toLowerCase();
}

function identityKey(a: RoutableAgent): string {
  return `${ownerKey(a.owner)}\u0000${a.agent.toLowerCase()}`;
}

function sameOwner(a: RoutableAgent, senderName: string | undefined): boolean {
  const s = (senderName ?? "").trim().toLowerCase();
  return Boolean(s) && ownerKey(a.owner) === s;
}

function toTarget(a: RoutableAgent): RoutedAgentTarget {
  const owner = (a.owner ?? "").trim();
  return owner ? { agent: a.agent, owner } : { agent: a.agent };
}

export function routeChatMessage(input: RouteMessageInput): AgentRouteResult {
  const text = (input.text ?? "").trim();
  if (!text) {
    return { targets: [], prompt: "", reason: "empty", offline: [] };
  }
  if (input.fromAgent) {
    return { targets: [], prompt: text, reason: "agent-message", offline: [] };
  }

  // Dedupe agents by (owner, name); first wins.
  const entries: RoutableAgent[] = [];
  const seenIdentities = new Set<string>();
  for (const raw of input.agents ?? []) {
    const agent = typeof raw?.agent === "string" ? raw.agent.trim() : "";
    const handle = typeof raw?.handle === "string" ? raw.handle.trim() : "";
    if (!agent || !handle) continue;
    const entry: RoutableAgent = {
      ...raw,
      agent,
      handle,
      owner: typeof raw.owner === "string" ? raw.owner.trim() : undefined,
    };
    const key = identityKey(entry);
    if (seenIdentities.has(key)) continue;
    seenIdentities.add(key);
    entries.push(entry);
  }

  // Alias map: full name, handle, owner-qualified handle@Owner.
  const aliasMap = new Map<string, { alias: string; entries: RoutableAgent[] }>();
  const addAlias = (alias: string, entry: RoutableAgent) => {
    const trimmed = alias.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    const group = aliasMap.get(key);
    if (group) {
      if (!group.entries.some((e) => identityKey(e) === identityKey(entry))) {
        group.entries.push(entry);
      }
    } else {
      aliasMap.set(key, { alias: trimmed, entries: [entry] });
    }
  };
  for (const entry of entries) {
    addAlias(entry.agent, entry);
    const handles = [entry.handle, ...(entry.aliases ?? [])];
    for (const handle of handles) addAlias(handle, entry);
    const owner = (entry.owner ?? "").trim();
    if (owner) {
      for (const handle of handles) addAlias(`${handle}@${owner}`, entry);
      addAlias(`${entry.agent}@${owner}`, entry);
    }
  }

  let rest = text;
  const hitGroups: Array<{ alias: string; entries: RoutableAgent[]; index: number }> = [];
  const aliasesByLength = [...aliasMap.values()].sort(
    (a, b) => b.alias.length - a.alias.length,
  );
  for (const group of aliasesByLength) {
    const re = new RegExp(
      `(^|\\s)@${escapeRegExp(group.alias)}(?=$|[\\s,.;:!?])`,
      "gi",
    );
    let found = false;
    rest = rest.replace(re, (_m, lead: string) => {
      found = true;
      return lead;
    });
    if (found) {
      const idx = text.toLowerCase().indexOf("@" + group.alias.toLowerCase());
      hitGroups.push({
        alias: group.alias,
        entries: group.entries,
        index: idx === -1 ? Number.MAX_SAFE_INTEGER : idx,
      });
    }
  }

  if (hitGroups.length > 0) {
    hitGroups.sort((a, b) => a.index - b.index);
    const chosen: RoutableAgent[] = [];
    const chosenIds = new Set<string>();
    let ambiguous = false;
    for (const group of hitGroups) {
      let pick: RoutableAgent | undefined;
      if (group.entries.length === 1) {
        pick = group.entries[0];
      } else {
        // Disambiguate by sender's own agent first, then unique online.
        const own = group.entries.filter((e) => sameOwner(e, input.senderName));
        if (own.length === 1) {
          pick = own[0];
        } else {
          const online = group.entries.filter((e) => e.online !== false);
          if (online.length === 1) pick = online[0];
          else ambiguous = true;
        }
      }
      if (pick) {
        const key = identityKey(pick);
        if (!chosenIds.has(key)) {
          chosenIds.add(key);
          chosen.push(pick);
        }
      }
    }
    const stripped = oneLine(rest);
    const body = withoutOpeningMentions(
      text,
      aliasesByLength.map((group) => group.alias),
    );
    // Still different: a name is used inside the text and must stay there.
    const prompt = stripped && oneLine(body) !== stripped ? text : stripped;
    if (ambiguous) {
      return {
        targets: [],
        prompt: prompt || AGENT_INTRO_PROMPT,
        reason: "ambiguous-mention",
        offline: [],
      };
    }
    const targets: RoutedAgentTarget[] = [];
    const offline: string[] = [];
    for (const a of chosen) {
      if (a.online === false) offline.push(a.agent);
      else targets.push(toTarget(a));
    }
    return {
      targets,
      prompt: prompt || AGENT_INTRO_PROMPT,
      reason: targets.length === 0 && offline.length > 0 ? "offline" : "explicit",
      offline,
    };
  }

  // No known agent matched, but an explicit @token exists: unknown addressee.
  // Never fall back to a default/follow-up agent here.
  if (hasExplicitAtToken(text)) {
    return { targets: [], prompt: text, reason: "unknown-mention", offline: [] };
  }

  const findUniqueByName = (
    ref?: AgentIdentityRef,
  ): RoutableAgent | undefined => {
    const rawName = typeof ref === "string" ? ref : ref?.agent;
    const needle = (typeof rawName === "string" ? rawName : "")
      .trim()
      .toLowerCase();
    if (!needle) return undefined;
    const targetOwner =
      typeof ref === "object" && ref
        ? (ref.owner ?? "").trim().toLowerCase()
        : "";
    const candidates = entries.filter((e) => e.agent.toLowerCase() === needle);
    if (candidates.length === 0) return undefined;
    if (targetOwner) {
      // Owner-qualified identity: only the owner who answered matches.
      const owned = candidates.filter(
        (e) => ownerKey(e.owner) === targetOwner,
      );
      if (owned.length === 1) return owned[0];
      const onlineOwned = owned.filter((e) => e.online !== false);
      return onlineOwned.length === 1 ? onlineOwned[0] : undefined;
    }
    const own = candidates.filter((e) => sameOwner(e, input.senderName));
    if (own.length === 1) return own[0];
    const online = candidates.filter((e) => e.online !== false);
    return online.length === 1 ? online[0] : undefined;
  };

  const follow = isFollowUpText(text)
    ? findUniqueByName(input.followUpAgent)
    : undefined;
  if (follow) {
    if (follow.online === false) {
      return {
        targets: [],
        prompt: text,
        reason: "offline",
        offline: [follow.agent],
      };
    }
    return {
      targets: [toTarget(follow)],
      prompt: text,
      reason: "follow-up",
      offline: [],
    };
  }
  const fallback = findUniqueByName(input.defaultAgent);
  if (fallback) {
    if (fallback.online === false) {
      return {
        targets: [],
        prompt: text,
        reason: "offline",
        offline: [fallback.agent],
      };
    }
    return {
      targets: [toTarget(fallback)],
      prompt: text,
      reason: "default-agent",
      offline: [],
    };
  }
  return { targets: [], prompt: text, reason: "quiet", offline: [] };
}

/**
 * Detect an `@crows` broadcast mention (case-insensitive, start or after
 * whitespace, followed by space/punctuation/end). Returns the text after
 * removing all broadcast tokens.
 */
export function parseCrowsBroadcast(text: string): {
  broadcast: boolean;
  rest: string;
} {
  const raw = typeof text === "string" ? text : "";
  if (!/(^|\s)@crows(?=$|[\s,.;:!?])/i.test(raw)) {
    return { broadcast: false, rest: raw.trim() };
  }
  const rest = raw
    .replace(/(^|\s)@crows(?=$|[\s,.;:!?])(?:[,.;:!?]+\s*)?/gi, " ")
    .replace(/^[\s,.;:!?]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  return { broadcast: true, rest };
}

/** Prompt used for every online agent pinged via `@crows`. */
export function buildCrowsBroadcastPrompt(rest: string): string {
  const text = typeof rest === "string" ? rest.trim() : "";
  if (!text) {
    return (
      "All-crows check-in via @crows: reply in one short line with your Crow name " +
      "and your current status (what you are doing or ready to help with)."
    );
  }
  return (
    `You were included in an @crows mention with this message: ${text}\n\n` +
    "Reply briefly (1-3 short sentences): start with your Crow name and a short status, then answer."
  );
}
