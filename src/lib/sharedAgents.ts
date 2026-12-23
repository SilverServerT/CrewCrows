import {
  isConnectionEnabled,
  type ConnectionEntry,
} from "./connections";
import { isConnectionRunnable } from "./agentRunner";
import {
  defaultAgentHandle,
  normalizeAgentHandle,
} from "./agentJobs";
import { AGENT_STATUS_DETAIL_MAX_LENGTH } from "./agentStatus";

/**
 * Pure helpers for per-connection crew sharing of multiple agents.
 *
 * An agent announcement is a `crewAgentStatus` entry whose detail is
 * `shared:<agent name> · @<handle> · <model>` (model optional, legacy
 * `shared:<name>` and `shared:<name> · @<handle>` still parse). These
 * helpers build/parse that detail, filter the own connections opted in
 * via `connection.shared`, and merge local + fresh peer announcements
 * into one deduped roster (own wins). No storage, no I/O.
 */

export const SHARED_AGENT_DETAIL_PREFIX = "shared:";
export const SHARED_AGENT_DETAIL_MAX_LENGTH = AGENT_STATUS_DETAIL_MAX_LENGTH;
export const SHARED_AGENT_FRESH_MS = 5 * 60_000;

const DETAIL_SEPARATOR = " · ";

export type SharedAgentAnnouncement = {
  agent: string;
  handle: string;
  model?: string;
};

function truncateTail(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return value.slice(0, Math.max(0, maxLength)).trimEnd();
}

/**
 * Build the status detail announcing one shared agent:
 * `shared:<name> · @<handle>` plus ` · <model>` when a model is set.
 * Always ≤ 140 chars; only the model tail (or an over-long name) is
 * trimmed so the syntax stays parseable.
 */
export function buildSharedAgentDetail(input: {
  name: string;
  handle?: string;
  model?: string;
}): string {
  const rawName = typeof input?.name === "string" ? input.name.trim() : "";
  let agent = rawName || "agent";
  const handle =
    normalizeAgentHandle(input?.handle) || defaultAgentHandle(agent);
  const max = SHARED_AGENT_DETAIL_MAX_LENGTH;
  const prefix = SHARED_AGENT_DETAIL_PREFIX;
  const handlePart = `${DETAIL_SEPARATOR}@${handle}`;
  if (prefix.length + agent.length + handlePart.length > max) {
    const room = Math.max(1, max - prefix.length - handlePart.length);
    agent = truncateTail(agent, room) || "agent";
  }
  const base = `${prefix}${agent}${handlePart}`;
  const model = typeof input?.model === "string" ? input.model.trim() : "";
  if (!model) return base;
  const modelRoom = max - base.length - DETAIL_SEPARATOR.length;
  if (modelRoom <= 0) return base;
  const trimmedModel = truncateTail(model, modelRoom);
  return trimmedModel ? `${base}${DETAIL_SEPARATOR}${trimmedModel}` : base;
}

/**
 * Parse a shared-agent status detail. Accepts the current format with
 * optional model and both legacy formats (no handle, no model). Returns
 * null when the detail isn't a shared announcement or has an empty name.
 */
export function parseSharedAgentDetail(
  detail: string,
): SharedAgentAnnouncement | null {
  if (
    typeof detail !== "string" ||
    !detail.startsWith(SHARED_AGENT_DETAIL_PREFIX)
  ) {
    return null;
  }
  const rest = detail.slice(SHARED_AGENT_DETAIL_PREFIX.length);
  const parts = rest.split("·");
  const agent = (parts[0] ?? "").trim();
  if (!agent) return null;
  const announcedHandle = (parts[1] ?? "").trim().replace(/^@/, "");
  const handle =
    normalizeAgentHandle(announcedHandle) || defaultAgentHandle(agent);
  const model = (parts[2] ?? "").trim() || undefined;
  const out: SharedAgentAnnouncement = { agent, handle };
  if (model) out.model = model;
  return out;
}

/**
 * Own connections opted into sharing: `shared === true`, enabled,
 * llm/agent, runnable, and either unscoped or scoped to `crewId`.
 */
export function sharedConnectionsForCrew(
  connections: ConnectionEntry[],
  crewId?: string,
): ConnectionEntry[] {
  const scopedCrew = typeof crewId === "string" ? crewId.trim() : "";
  return connections.filter(
    (c) =>
      c.shared === true &&
      isConnectionEnabled(c) &&
      (c.kind === "llm" || c.kind === "agent") &&
      isConnectionRunnable(c) &&
      (!scopedCrew || !c.crewId || c.crewId === scopedCrew),
  );
}

export type SharedAgentOwnEntry = {
  owner: string;
  agent: string;
  handle?: string;
  model?: string;
};

export type SharedAgentPeerAnnouncement = {
  owner: string;
  detail: string;
  ts: number;
};

export type SharedAgentMergeOptions = {
  freshnessMs?: number;
  now?: number;
};

export type SharedAgent = {
  agent: string;
  owner: string;
  handle: string;
  model?: string;
  /** True for entries from this device's own connections. */
  local?: boolean;
};

function cleanModel(value: unknown): string | undefined {
  const model = typeof value === "string" ? value.trim() : "";
  return model || undefined;
}

/**
 * Merge own shared agents with peer announcements into a roster.
 * Own entries come first and win dedupe by (owner, agent) identity
 * (both lowercased), so same-named agents from different owners both
 * survive; announcements older than `freshnessMs` (default 5 min) are
 * ignored.
 */
export function mergeSharedAgents(
  own: SharedAgentOwnEntry[],
  peerAnnouncements: SharedAgentPeerAnnouncement[],
  opts: SharedAgentMergeOptions = {},
): SharedAgent[] {
  const now =
    typeof opts.now === "number" && Number.isFinite(opts.now)
      ? opts.now
      : Date.now();
  const freshnessMs =
    typeof opts.freshnessMs === "number" &&
    Number.isFinite(opts.freshnessMs) &&
    opts.freshnessMs >= 0
      ? opts.freshnessMs
      : SHARED_AGENT_FRESH_MS;
  const out: SharedAgent[] = [];
  const seen = new Set<string>();

  for (const entry of own ?? []) {
    if (!entry) continue;
    const agent = typeof entry.agent === "string" ? entry.agent.trim() : "";
    if (!agent) continue;
    const owner = typeof entry.owner === "string" ? entry.owner.trim() : "";
    const key = `${owner.toLowerCase()}\u0000${agent.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const handle =
      normalizeAgentHandle(entry.handle) || defaultAgentHandle(agent);
    const model = cleanModel(entry.model);
    out.push({
      agent,
      owner,
      handle,
      ...(model ? { model } : {}),
      local: true,
    });
  }

  for (const announcement of peerAnnouncements ?? []) {
    if (!announcement) continue;
    if (
      typeof announcement.ts !== "number" ||
      !Number.isFinite(announcement.ts)
    ) {
      continue;
    }
    if (now - announcement.ts > freshnessMs) continue;
    const owner =
      typeof announcement.owner === "string"
        ? announcement.owner.trim()
        : "";
    if (!owner) continue;
    const parsed = parseSharedAgentDetail(announcement.detail);
    if (!parsed) continue;
    const key = `${owner.toLowerCase()}\u0000${parsed.agent.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      agent: parsed.agent,
      owner,
      handle: parsed.handle,
      ...(parsed.model ? { model: parsed.model } : {}),
    });
  }

  return out;
}
