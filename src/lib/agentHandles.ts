/**
 * The short @names of this device's bots. An automatic name ends by what the
 * bot does (`-img`, `-code`) and is unique across the whole connection list,
 * so every caller passes that list. A typed short name is never changed, and
 * nothing here is stored.
 */

import {
  AGENT_HANDLE_MAX_LENGTH,
  agentDisplayName,
  defaultAgentHandle,
  normalizeAgentHandle,
} from "./agentJobs";
import { isClaudeCode } from "./claudeCode";
import type { ConnectionKind } from "./connections";
import { hasPictureTwin } from "./pictureBots";

export type HandleSource = {
  id: string;
  name: string;
  agentName?: string;
  agentHandle?: string;
  kind?: ConnectionKind;
  templateId?: string;
  url?: string;
  imageModel?: string;
  /** The picture bot of the text connection with the same id. */
  twin?: true;
};

export type AgentKindWord = "text" | "pictures" | "code";

/** Longer than any connection name, to see a name before it is cut. */
const UNCUT = 200;
const DRAFT_ID = "draft";

export function agentKindWord(conn: {
  kind?: ConnectionKind;
  templateId?: string;
}): AgentKindWord {
  if (conn.kind === "image") return "pictures";
  return conn.templateId === "opencode" || isClaudeCode(conn) ? "code" : "text";
}

function mentionable(conn: HandleSource): boolean {
  return (
    conn.kind === undefined ||
    conn.kind === "llm" ||
    conn.kind === "agent" ||
    conn.kind === "image"
  );
}

/** The automatic name, cut so that the ending and any number stay whole. */
function automaticHandle(conn: HandleSource, number: number): string {
  const word = agentKindWord(conn);
  const suffix = word === "pictures" ? "img" : word === "code" ? "code" : "";
  const full = defaultAgentHandle(agentDisplayName(conn), UNCUT);
  // "claude-code" and "opencode" already say it.
  const says =
    suffix === "code"
      ? full.endsWith("code")
      : suffix === "img" && (full === "img" || full.endsWith("-img"));
  const count = number > 1 ? `-${number}` : "";
  if (says && (full + count).length <= AGENT_HANDLE_MAX_LENGTH) {
    return full + count;
  }
  const ending = suffix ? `-${suffix}` : "";
  const stem =
    ending && full.endsWith(ending) ? full.slice(0, -ending.length) : full;
  const room = AGENT_HANDLE_MAX_LENGTH - ending.length - count.length;
  return stem.slice(0, room).replace(/-+$/, "") + ending + count;
}

/** A connection's picture bot shares its id, not its name. */
function botKey(conn: { id: string; twin?: true }): string {
  return conn.twin ? `${conn.id}#img` : conn.id;
}

/** The text bot's name with `-img`, cut and numbered like the others. */
function twinHandle(textName: string, number: number): string {
  const ending = `-img${number > 1 ? `-${number}` : ""}`;
  const room = AGENT_HANDLE_MAX_LENGTH - ending.length;
  return textName.slice(0, room).replace(/-+$/, "") + ending;
}

type Names = {
  /** Current short name by bot. */
  current: Map<string, string>;
  /** Whether no other bot goes by `name`. */
  free: (name: string, id: string) => boolean;
};

function assignNames(connections: readonly HandleSource[]): Names {
  const bots = connections.filter(mentionable);
  const typed = new Set(
    bots.map((c) => normalizeAgentHandle(c.agentHandle)).filter(Boolean),
  );
  const fullNames = new Map<string, Set<string>>();
  for (const c of bots) {
    for (const name of [c.name, agentDisplayName(c)]) {
      const key = name.trim().toLowerCase();
      fullNames.set(key, new Set([...(fullNames.get(key) ?? []), c.id]));
    }
  }
  const current = new Map<string, string>();
  const used = new Set<string>();
  // "img" is reserved for `@img`; only a typed short name may take it.
  const free = (name: string, id: string) =>
    name !== "img" &&
    !typed.has(name) &&
    !used.has(name) &&
    [...(fullNames.get(name) ?? [])].every((owner) => owner === id);
  for (const c of bots) {
    const own = normalizeAgentHandle(c.agentHandle);
    if (own) {
      current.set(c.id, own);
      continue;
    }
    // List order decides who keeps the plain name.
    let number = 1;
    let name = automaticHandle(c, number);
    while (!free(name, c.id)) name = automaticHandle(c, (number += 1));
    current.set(c.id, name);
    used.add(name);
  }
  // After all others, so that no existing bot loses its name to a new one.
  for (const c of bots.filter((b) => !b.twin && hasPictureTwin(b))) {
    const textName = current.get(c.id) ?? "";
    let number = 1;
    let name = twinHandle(textName, number);
    while (typed.has(name) || used.has(name) || fullNames.has(name)) {
      name = twinHandle(textName, (number += 1));
    }
    current.set(botKey({ id: c.id, twin: true }), name);
    used.add(name);
  }
  return { current, free };
}

/** Short name of one connection among `connections`. */
export function agentHandleFor(
  conn: HandleSource,
  connections: readonly HandleSource[],
): string {
  return (
    assignNames(connections).current.get(botKey(conn)) ??
    (normalizeAgentHandle(conn.agentHandle) || automaticHandle(conn, 1))
  );
}

/**
 * Every short name that reaches this connection: the current one, then the
 * automatic names it had before endings, unless another bot goes by one now.
 * Picture bots get none, so that an old habit never costs money.
 */
export function agentAliasHandles(
  conn: HandleSource,
  connections: readonly HandleSource[],
): string[] {
  const { current, free } = assignNames(connections);
  const taken = new Set(current.values());
  const oldNames = (c: HandleSource): string[] => {
    if (!mentionable(c) || c.kind === "image") return [];
    const display = agentDisplayName(c);
    return [
      ...(normalizeAgentHandle(c.agentHandle)
        ? []
        : [defaultAgentHandle(display)]),
      // A renamed agent also answered to its connection's name.
      ...(display.trim().toLowerCase() !== c.name.trim().toLowerCase()
        ? [defaultAgentHandle(c.name)]
        : []),
    ];
  };
  const mine: string[] = [agentHandleFor(conn, connections)];
  for (const c of connections) {
    for (const name of oldNames(c)) {
      if (taken.has(name) || !free(name, c.id)) continue;
      taken.add(name);
      if (c.id === conn.id) mine.push(name);
    }
  }
  return mine;
}

/** The name a connection being added or edited would get. */
export function previewAgentHandle(
  connections: readonly HandleSource[],
  draft: Omit<HandleSource, "id" | "agentHandle">,
  editingId: string | null,
): string {
  const entry: HandleSource = { ...draft, id: editingId ?? DRAFT_ID };
  const list = connections.some((c) => c.id === entry.id)
    ? connections.map((c) => (c.id === entry.id ? entry : c))
    : [...connections, entry];
  return agentHandleFor(entry, list);
}
