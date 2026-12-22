export type MentionToken = {
  /** Index of the `@` in the draft text. */
  start: number;
  /** Text typed after `@` up to the cursor. */
  query: string;
};

/**
 * Find an `@query` token ending exactly at the cursor, preceded by the
 * start of the text or whitespace (so `user@host` never triggers).
 * Returns null when the cursor is not inside a mention token.
 */
export function findMentionToken(text: string, cursor: number): MentionToken | null {
  const upto = text.slice(0, cursor);
  const match = upto.match(/(?:^|\s)@([\p{L}\p{N}_-]*)$/u);
  if (!match || match[1] === undefined) return null;
  const query = match[1];
  return { start: upto.length - query.length - 1, query };
}

/**
 * Rank candidates for a mention query: prefix matches first (alphabetical),
 * then substring matches (alphabetical). Empty query returns all, capped.
 */
export function rankMentionCandidates(
  candidates: string[],
  query: string,
  limit = 8,
): string[] {
  const q = query.toLowerCase();
  const matches = candidates.filter((name) =>
    name.toLowerCase().includes(q),
  );
  matches.sort((a, b) => {
    const aStarts = a.toLowerCase().startsWith(q) ? 0 : 1;
    const bStarts = b.toLowerCase().startsWith(q) ? 0 : 1;
    if (aStarts !== bStarts) return aStarts - bStarts;
    return a.localeCompare(b);
  });
  return matches.slice(0, limit);
}

/** Replace the mention token range with `@Name ` (trailing space included). */
export function replaceMention(
  text: string,
  token: MentionToken,
  end: number,
  name: string,
): string {
  const insert = `@${name} `;
  return text.slice(0, token.start) + insert + text.slice(end);
}

export type AgentMentionMatch = {
  /** Matched agent names (original casing, in order of appearance). */
  agents: string[];
  /** Message text with the @mention tokens removed, whitespace collapsed. */
  prompt: string;
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Find `@Agent Name` mentions for shared agent labels. Labels may contain
 * spaces or parentheses (connection names, e.g. "Gemini Free (text)");
 * longest names match first so a short name never swallows a longer one.
 * A mention token needs a start/whitespace before `@` and a space, end, or
 * punctuation after the name.
 */
export function matchAgentMentions(
  text: string,
  agentNames: string[],
): AgentMentionMatch {
  const names = [...new Set(agentNames.map((n) => n.trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  let rest = text;
  const matched: Array<{ name: string; index: number }> = [];
  for (const name of names) {
    const re = new RegExp(
      `(^|\\s)@${escapeRegExp(name)}(?=$|[\\s,.;:!?])`,
      "gi",
    );
    const hit = text.toLowerCase().indexOf("@" + name.toLowerCase());
    let found = false;
    rest = rest.replace(re, (_m, lead: string) => {
      found = true;
      return lead;
    });
    if (found) matched.push({ name, index: hit === -1 ? Number.MAX_SAFE_INTEGER : hit });
  }
  matched.sort((a, b) => a.index - b.index);
  return {
    agents: matched.map((m) => m.name),
    prompt: rest.replace(/[ \t]+/g, " ").replace(/\s+/g, " ").trim(),
  };
}

export type AgentAliasGroup = {
  /** Canonical agent id returned on match (e.g. connection name). */
  id: string;
  /** Aliases matched in chat (name, short handle). */
  aliases: string[];
};

/**
 * Match chat text against agent alias groups (full names + short handles),
 * returning matched ids in order of appearance and the prompt with matched
 * mention tokens removed.
 */
export function matchAgentAliases(
  text: string,
  agents: AgentAliasGroup[],
): { ids: string[]; prompt: string } {
  const aliasMap = new Map<string, string>();
  const aliases: string[] = [];
  for (const agent of agents) {
    for (const raw of agent.aliases) {
      const alias = raw.trim();
      if (!alias) continue;
      const key = alias.toLowerCase();
      if (aliasMap.has(key)) continue;
      aliasMap.set(key, agent.id);
      aliases.push(alias);
    }
  }
  const matched = matchAgentMentions(text, aliases);
  const ids: string[] = [];
  for (const alias of matched.agents) {
    const id = aliasMap.get(alias.toLowerCase());
    if (id && !ids.includes(id)) ids.push(id);
  }
  return { ids, prompt: matched.prompt };
}
