import { AGENT_NAME_MAX_LENGTH } from "./connections";

/**
 * Agent identity prompt helpers: tell an AI who it is (its Crow display
 * name and Crew) independently of the underlying connection label.
 * Pure + bounded so untrusted stored values can never expand the prompt.
 */

export const AGENT_IDENTITY_NAME_MAX_LENGTH = AGENT_NAME_MAX_LENGTH;
export const AGENT_IDENTITY_CREW_MAX_LENGTH = 80;

export type AgentIdentityInput = {
  agentName?: string;
  crewName?: string;
};

export type ComposeAgentSystemPromptInput = AgentIdentityInput & {
  extra?: string;
  /** False only for a program whose own fixed prompt says the same. */
  chatRules?: boolean;
};

/** What every chat agent must know about itself. Keep it short. */
export const CHAT_AGENT_RULES =
  "You cannot make or post pictures: never claim you did and never write picture links. " +
  'If asked for one, say so in one sentence and point to @img or the "Generate an AI image" button in the chat. ' +
  "Reply only in your answer; never act in the Crew app any other way, except with Crew tools offered to you.";

function stripControlChars(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code === 127 || code === 0x2028 || code === 0x2029) {
      out += " ";
    } else {
      out += ch;
    }
  }
  return out;
}

function sanitizeIdentityText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  const cleaned = stripControlChars(value)
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, maxLength).trim();
}

function hasIdentity(input: AgentIdentityInput): boolean {
  const name = sanitizeIdentityText(
    input.agentName,
    AGENT_IDENTITY_NAME_MAX_LENGTH,
  );
  const crew = sanitizeIdentityText(
    input.crewName,
    AGENT_IDENTITY_CREW_MAX_LENGTH,
  );
  return Boolean(name || crew);
}

/**
 * Short system prompt telling the model its Crow name and Crew membership.
 * Empty/missing names fall back to "Crow"/"Crew".
 */
export function buildAgentIdentityPrompt(
  input: AgentIdentityInput = {},
): string {
  const name =
    sanitizeIdentityText(input?.agentName, AGENT_IDENTITY_NAME_MAX_LENGTH) ||
    "Crow";
  const crew =
    sanitizeIdentityText(input?.crewName, AGENT_IDENTITY_CREW_MAX_LENGTH) ||
    "Crew";
  return `You are a Crow named ${name} and are part of the Crow Crew "${crew}".`;
}

/**
 * Compose a chat agent's system prompt: identity (when a name or crew is
 * provided), the chat rules and optional extra text, separated by blank lines.
 * Returns undefined only when all three are absent.
 */
export function composeAgentSystemPrompt(
  input: ComposeAgentSystemPromptInput = {},
): string | undefined {
  const parts: string[] = [];
  if (hasIdentity(input ?? {})) {
    parts.push(buildAgentIdentityPrompt(input ?? {}));
  }
  if (input?.chatRules !== false) parts.push(CHAT_AGENT_RULES);
  const extra = typeof input?.extra === "string" ? input.extra.trim() : "";
  if (extra) parts.push(extra);
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}
