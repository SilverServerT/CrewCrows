import {
  isConnectionEnabled,
  type ConnectionEntry,
} from "./connections";
import { isConnectionRunnable } from "./agentRunner";
import { isOwnerOnlyConnection } from "./claudeCode";
import {
  defaultAgentHandle,
  normalizeAgentHandle,
} from "./agentJobs";
import { AGENT_STATUS_DETAIL_MAX_LENGTH } from "./agentStatus";

/**
 * Pure helpers for per-connection crew sharing of multiple agents.
 *
 * An agent announcement is a `crewAgentStatus` entry whose detail is
 * `shared:<agent name> · @<handle> · <model> · id=<connection id>`
 * (model and trailing id optional; legacy `shared:<name>` and
 * `shared:<name> · @<handle>` still parse). The id is the owner-side
 * connection identity, so renaming an agent keeps the same peer slot
 * instead of creating a second one. These helpers build/parse that
 * detail, filter the own connections opted in via `connection.shared`,
 * and merge local + fresh peer announcements into one deduped roster
 * (own wins). No storage, no I/O.
 */

export const SHARED_AGENT_DETAIL_PREFIX = "shared:";
export const SHARED_AGENT_DETAIL_MAX_LENGTH = AGENT_STATUS_DETAIL_MAX_LENGTH;
export const SHARED_AGENT_FRESH_MS = 5 * 60_000;
export const SHARED_AGENT_ID_MAX_LENGTH = 128;

const DETAIL_SEPARATOR = " · ";
const SHARED_AGENT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export type SharedAgentAnnouncement = {
  agent: string;
  handle: string;
  model?: string;
  agentId?: string;
};

/** Validate/normalize an owner-side shared-agent connection id ("" when invalid). */
export function normalizeSharedAgentId(value: unknown): string {
  if (typeof value !== "string") return "";
  const id = value.trim();
  if (!id || id.length > SHARED_AGENT_ID_MAX_LENGTH) return "";
  if (!SHARED_AGENT_ID_PATTERN.test(id)) return "";
  return id;
}

function truncateTail(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return value.slice(0, Math.max(0, maxLength)).trimEnd();
}

/**
 * Build the status detail announcing one shared agent:
 * `shared:<name> · @<handle>` plus ` · <model>` when a model is set.
 * The optional stable connection id is always the 4th segment
 * (` · <model> · id=<id>`), with an empty model slot when no model is
 * set, so older clients still parse the model as parts[2]. Always
 * ≤ 140 chars; the model tail or an over-long name is trimmed, and the
 * id is omitted if it cannot fit without corrupting agent/handle.
 */
export function buildSharedAgentDetail(input: {
  name: string;
  handle?: string;
  model?: string;
  agentId?: string;
}): string {
  const rawName = typeof input?.name === "string" ? input.name.trim() : "";
  let agent = rawName || "agent";
  const handle =
    normalizeAgentHandle(input?.handle) || defaultAgentHandle(agent);
  const max = SHARED_AGENT_DETAIL_MAX_LENGTH;
  const prefix = SHARED_AGENT_DETAIL_PREFIX;
  const handlePart = `${DETAIL_SEPARATOR}@${handle}`;
  const agentId = normalizeSharedAgentId(input?.agentId);
  const idSeg = agentId ? `id=${agentId}` : "";
  const minIdSuffix = idSeg
    ? `${DETAIL_SEPARATOR}${DETAIL_SEPARATOR}${idSeg}`
    : "";
  const minWithId = prefix.length + 1 + handlePart.length + minIdSuffix.length;
  const keepId = Boolean(agentId) && minWithId <= max;

  if (keepId) {
    if (prefix.length + agent.length + handlePart.length + minIdSuffix.length > max) {
      const room = Math.max(
        1,
        max - prefix.length - handlePart.length - minIdSuffix.length,
      );
      agent = truncateTail(agent, room) || "agent";
    }
  } else if (prefix.length + agent.length + handlePart.length > max) {
    const room = Math.max(1, max - prefix.length - handlePart.length);
    agent = truncateTail(agent, room) || "agent";
  }
  const base = `${prefix}${agent}${handlePart}`;
  const model = typeof input?.model === "string" ? input.model.trim() : "";

  if (keepId) {
    // Fixed space for base + separator + (empty) model slot + separator + id.
    const modelRoom =
      max - base.length - DETAIL_SEPARATOR.length * 2 - idSeg.length;
    const trimmedModel = modelRoom > 0 ? truncateTail(model, modelRoom) : "";
    return `${base}${DETAIL_SEPARATOR}${trimmedModel}${DETAIL_SEPARATOR}${idSeg}`;
  }

  if (!model) return base;
  const modelRoom = max - base.length - DETAIL_SEPARATOR.length;
  if (modelRoom <= 0) return base;
  const trimmedModel = truncateTail(model, modelRoom);
  return trimmedModel ? `${base}${DETAIL_SEPARATOR}${trimmedModel}` : base;
}

/**
 * Parse a shared-agent status detail. Accepts the current format with
 * optional model/4th-segment id and legacy formats (no handle, no
 * model). Returns null when the detail isn't a shared announcement or
 * has an empty name.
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
  let agentId: string | undefined;
  if (parts.length > 3) {
    const idPart = (parts[3] ?? "").trim();
    if (idPart.startsWith("id=")) {
      const parsedId = normalizeSharedAgentId(idPart.slice(3));
      if (parsedId) agentId = parsedId;
    }
  }
  const out: SharedAgentAnnouncement = { agent, handle };
  if (model) out.model = model;
  if (agentId) out.agentId = agentId;
  return out;
}

/**
 * Stable announcement storage/dedupe key: owner + connection id when
 * present (survives renames), else the legacy owner + agent-name key.
 */
export function sharedAnnouncementKey(
  owner: string,
  parsed:
    | Pick<SharedAgentAnnouncement, "agent" | "agentId">
    | null
    | undefined,
): string {
  const ownerKey =
    typeof owner === "string" ? owner.trim().toLowerCase() : "";
  const agentId = normalizeSharedAgentId(parsed?.agentId);
  if (agentId) return `${ownerKey}\u0000id:${agentId}`;
  const agent =
    typeof parsed?.agent === "string" ? parsed.agent.trim().toLowerCase() : "";
  return `${ownerKey}\u0000${agent}`;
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
      !isOwnerOnlyConnection(c) &&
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
  agentId?: string;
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
  agentId?: string;
  /** True for entries from this device's own connections. */
  local?: boolean;
};

function cleanModel(value: unknown): string | undefined {
  const model = typeof value === "string" ? value.trim() : "";
  return model || undefined;
}

function legacySharedKey(owner: string, agent: string): string {
  return `${owner.trim().toLowerCase()}\u0000${agent.trim().toLowerCase()}`;
}

/**
 * Merge own shared agents with peer announcements into a roster.
 * Own entries come first and win dedupe by stable (owner, connection id)
 * identity when present, falling back to legacy (owner, agent) identity;
 * same-named agents from different owners both survive. Announcements
 * older than `freshnessMs` (default 5 min) are ignored, and a newer
 * announcement for the same stable identity replaces an older one
 * (latest ts wins on a rename race).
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
  const ownStableKeys = new Set<string>();
  const ownLegacyKeys = new Set<string>();

  for (const entry of own ?? []) {
    if (!entry) continue;
    const agent = typeof entry.agent === "string" ? entry.agent.trim() : "";
    if (!agent) continue;
    const owner = typeof entry.owner === "string" ? entry.owner.trim() : "";
    const agentId = normalizeSharedAgentId(entry.agentId);
    const stableKey = agentId ? `${owner.toLowerCase()}\u0000id:${agentId}` : "";
    const key = stableKey || legacySharedKey(owner, agent);
    if (stableKey) ownStableKeys.add(stableKey);
    ownLegacyKeys.add(legacySharedKey(owner, agent));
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
      ...(agentId ? { agentId } : {}),
      local: true,
    });
  }

  const peerWinners = new Map<
    string,
    {
      key: string;
      owner: string;
      ts: number;
      parsed: NonNullable<ReturnType<typeof parseSharedAgentDetail>>;
    }
  >();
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
    const key = sharedAnnouncementKey(owner, parsed);
    if (ownStableKeys.has(key)) continue;
    if (ownLegacyKeys.has(legacySharedKey(owner, parsed.agent))) continue;
    const prev = peerWinners.get(key);
    if (prev && prev.ts >= announcement.ts) continue;
    peerWinners.set(key, { key, owner, ts: announcement.ts, parsed });
  }
  for (const winner of peerWinners.values()) {
    if (seen.has(winner.key)) continue;
    seen.add(winner.key);
    out.push({
      agent: winner.parsed.agent,
      owner: winner.owner,
      handle: winner.parsed.handle,
      ...(winner.parsed.model ? { model: winner.parsed.model } : {}),
      ...(winner.parsed.agentId ? { agentId: winner.parsed.agentId } : {}),
    });
  }

  return out;
}
