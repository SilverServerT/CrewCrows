/**
 * Chat-driven model switching for local agent connections.
 *
 * Lets the owner change a local LLM/Ollama connection's model from chat:
 *   @ollama use qwen3.5:9b-64k
 *   @ollama switch to llama3.1:latest
 *   @ollama model qwen3:8b
 *   @ollama models            (picker: 4 relevant models)
 *   @ollama list              (all installed models, capped at 30)
 *
 * Only explicit @mentions of a local connection are accepted; plain chat and
 * unknown/ambiguous mentions are never treated as commands. Pure parser.
 */

import { agentAliasHandles, agentHandleFor } from "./agentHandles";
import { agentDisplayName } from "./agentJobs";
import type { ConnectionEntry } from "./connections";
import { matchAgentAliases } from "./mentions";

export type ModelPromptCommand =
  | { kind: "switch"; model: string }
  | { kind: "list" }
  | { kind: "all" }
  | { kind: "help" };

export type ConnectionModelCommand =
  | {
      kind: "switch";
      model: string;
      connectionId: string;
      connectionName: string;
      handle: string;
    }
  | {
      kind: "list";
      connectionId: string;
      connectionName: string;
      handle: string;
    }
  | {
      kind: "all";
      connectionId: string;
      connectionName: string;
      handle: string;
    }
  | {
      kind: "help";
      connectionId: string;
      connectionName: string;
      handle: string;
    };

const ALL_PATTERNS = [
  /^(?:please\s+)?(?:list|ls)\??$/i,
  /^(?:please\s+)?(?:model\s+)?list\??$/i,
  /^(?:please\s+)?(?:list|show)\s+(?:all\s+)?(?:the\s+)?(?:installed\s+|available\s+)?models\??$/i,
  /^(?:please\s+)?(?:all|every)\s+models\??$/i,
  /^(?:please\s+)?models\s+(?:all|list)\??$/i,
];

const LIST_PATTERNS = [
  /^(?:please\s+)?models\??$/i,
  /^(?:what|which)\s+models(?:\s+(?:are\s+)?(?:installed|available|do\s+you\s+have))?\??$/i,
];

const HELP_PATTERNS = [
  /^(?:please\s+)?model\??$/i,
  /^(?:please\s+)?(?:model\s+)?help\??$/i,
  /^(?:how\s+(?:do\s+i|to|can\s+i)\s+)?(?:change|switch|set|pick|choose)\s+(?:the\s+|my\s+)?model\??$/i,
];

const SWITCH_PATTERNS: RegExp[] = [
  /^(?:please\s+)?(?:switch|change)\s+(?:the\s+)?model\s+to\s+(.+)$/i,
  /^(?:please\s+)?(?:switch|change)\s+to\s+(?:the\s+)?(?:model\s+)?(.+)$/i,
  /^(?:please\s+)?(?:use|load|set)\s+(?:the\s+)?model\s+(?:to\s+)?(.+)$/i,
  /^(?:please\s+)?(?:set\s+)?(?:the\s+)?model\b\s*(?:to|=|:)?\s*(.+)$/i,
];

/** Require a model-id-looking token for the short "use X" form. */
const USE_TAIL_RE = /^(?:please\s+)?(?:use|load)\s+["'`]?([^\s"'`]+)["'`]?\s*$/i;

function cleanModelToken(raw: string): string {
  return raw
    .trim()
    .replace(/^model\s+/i, "")
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/[?!]+$/, "")
    .trim();
}

/** Parse the prompt part (after the @mention is stripped). */
export function parseModelPromptCommand(
  prompt: string,
): ModelPromptCommand | null {
  const text = prompt.trim();
  if (!text) return null;
  for (const re of ALL_PATTERNS) {
    if (re.test(text)) return { kind: "all" };
  }
  for (const re of LIST_PATTERNS) {
    if (re.test(text)) return { kind: "list" };
  }
  for (const re of HELP_PATTERNS) {
    if (re.test(text)) return { kind: "help" };
  }
  for (const re of SWITCH_PATTERNS) {
    const m = text.match(re);
    if (!m) continue;
    const model = cleanModelToken(m[1] ?? "");
    if (!model || /\s/.test(model)) continue;
    return { kind: "switch", model };
  }
  const tail = text.match(USE_TAIL_RE);
  if (tail) {
    const model = cleanModelToken(tail[1] ?? "");
    // "use X" without the word model is only a command for model-id-ish
    // tokens (e.g. qwen3:8b, llama3.1:latest, openai/gpt-4o) so ordinary
    // one-word prompts like "@ollama use json" stay normal chat.
    if (model && ["/", ":", "@", "."].some((ch) => model.includes(ch))) {
      return { kind: "switch", model };
    }
  }
  return null;
}

/**
 * Resolve a chat line to a local connection + model command. Requires
 * exactly one matched local connection alias; anything else returns null.
 */
export function parseModelChatCommand(
  text: string,
  connections: ConnectionEntry[],
): ConnectionModelCommand | null {
  const local = (connections ?? []).filter(
    (c) =>
      (c.kind === "llm" || c.kind === "agent") &&
      typeof c.name === "string" &&
      c.name.trim().length > 0,
  );
  if (local.length === 0) return null;
  const mention = matchAgentAliases(
    text,
    local.map((c) => ({
      id: c.id,
      aliases: [
        c.name,
        agentDisplayName(c),
        ...agentAliasHandles(c, connections),
      ],
    })),
  );
  if (mention.ids.length !== 1) return null;
  const conn = local.find((c) => c.id === mention.ids[0]);
  if (!conn) return null;
  const cmd = parseModelPromptCommand(mention.prompt);
  if (!cmd) return null;
  const base = {
    connectionId: conn.id,
    connectionName: conn.name,
    handle: agentHandleFor(conn, connections),
  };
  return cmd.kind === "switch"
    ? { kind: "switch", model: cmd.model, ...base }
    : { kind: cmd.kind, ...base };
}
