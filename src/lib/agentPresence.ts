import { agentHandleFor } from "./agentHandles";
import {
  agentDisplayName,
  agentShareCoversCrew,
  type AgentShareSettings,
} from "./agentJobs";
import { isAgentStatusFresh, type CrewAgentStatus } from "./agentStatus";
import { isOwnerOnlyConnection } from "./claudeCode";
import { loadConnections, type ConnectionEntry } from "./connections";
import { withNewest } from "./peerLimits";
import {
  buildSharedAgentDetail,
  parseSharedAgentDetail,
  sharedAnnouncementKey,
  sharedConnectionsForCrew,
} from "./sharedAgents";

export type PeerSharedAnnouncements = Record<
  string,
  { owner: string; detail: string; ts: number }
>;

/** The `shared:` status detail that announces one of this device's connections. */
export function connectionSharedDetail(
  conn: ConnectionEntry,
  connections: ConnectionEntry[] = loadConnections(),
): string {
  return buildSharedAgentDetail({
    name: agentDisplayName(conn),
    handle: agentHandleFor(conn, connections),
    model: conn.model,
    agentId: conn.id,
  });
}

/**
 * The Agent-share connection. By id only: another connection with the same
 * name was not shared.
 */
export function findOwnSharedConnection(
  connections: ConnectionEntry[],
  settings: AgentShareSettings,
): ConnectionEntry | undefined {
  return settings.enabled
    ? connections.find(
        (c) => c.id === settings.connectionId && !isOwnerOnlyConnection(c),
      )
    : undefined;
}

/** Name the Agent share is announced and listed under in this crew, if any. */
export function ownShareLabel(
  settings: AgentShareSettings,
  crewId: string,
  connections: ConnectionEntry[],
): string | null {
  if (!agentShareCoversCrew(settings, crewId)) return null;
  const conn = findOwnSharedConnection(connections, settings);
  return conn ? agentDisplayName(conn) : null;
}

/** Announcement of the Agent-share connection, by its label if it is gone. */
export function ownSharedDetail(
  label: string,
  settings: AgentShareSettings,
): string {
  const connections = loadConnections();
  const conn = findOwnSharedConnection(connections, settings);
  return buildSharedAgentDetail({
    name: conn ? agentDisplayName(conn) : label,
    handle: conn ? agentHandleFor(conn, connections) : undefined,
    model: conn?.model,
    agentId: conn?.id,
  });
}

/** Tell a room that was just joined which agents this device shares. */
export function announceSharedAgents({
  label,
  settings,
  crewId,
  send,
}: {
  label: string | null;
  settings: AgentShareSettings;
  crewId: string;
  send: (kind: "thinking", detail: string) => void;
}): void {
  if (label) send("thinking", ownSharedDetail(label, settings));
  for (const c of sharedConnectionsForCrew(loadConnections(), crewId)) {
    send("thinking", connectionSharedDetail(c));
  }
}

/** Peer announcements with a `shared:` status filed in. */
export function withPeerAnnouncement(
  prev: PeerSharedAnnouncements,
  status: CrewAgentStatus,
): PeerSharedAnnouncements {
  // Key by stable connection id when present so a rename replaces the
  // peer's old entry instead of duplicating it.
  const parsed = parseSharedAgentDetail(status.detail);
  const key = parsed
    ? sharedAnnouncementKey(status.from, parsed)
    : `${status.from}\u0000${status.detail}`;
  const existing = prev[key];
  if (existing && existing.ts > status.ts) return prev;
  const next = { ...prev };
  if (parsed?.agentId) {
    // Once a peer announces a stable id, drop any pre-upgrade
    // legacy (id-less) entries from that same owner.
    for (const [otherKey, entry] of Object.entries(next)) {
      if (otherKey === key || entry.owner !== status.from) continue;
      if (!parseSharedAgentDetail(entry.detail)?.agentId) {
        delete next[otherKey];
      }
    }
  }
  return withNewest(next, key, {
    owner: status.from,
    detail: status.detail,
    ts: status.ts,
  });
}

/** Peer activity badges with the new one in and the stale ones out. */
export function withAgentStatus(
  prev: Record<string, CrewAgentStatus>,
  status: CrewAgentStatus,
): Record<string, CrewAgentStatus> {
  const now = Date.now();
  const next: Record<string, CrewAgentStatus> = {};
  for (const [from, entry] of Object.entries(prev)) {
    if (isAgentStatusFresh(entry, now)) next[from] = entry;
  }
  return withNewest(next, status.from, status);
}
