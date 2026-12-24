import { connectionAvailability, knownPeerAgents } from "./agentAvailability";
import { templateById } from "./connectionTemplates";
import { pictureConnections } from "./pictureBots";
import { isOwnerOnlyConnection } from "./claudeCode";
import { agentHandleFor, agentKindWord } from "./agentHandles";
import {
  agentDisplayName,
  type AgentShareSettings,
} from "./agentJobs";
import {
  findOwnSharedConnection,
  type PeerSharedAnnouncements,
} from "./agentPresence";
import { isConnectionRunnable } from "./agentRunner";
import type { CrewAgentStatus } from "./agentStatus";
import { isConnectionEnabled, type ConnectionEntry } from "./connections";
import {
  mergeSharedAgents,
  sharedConnectionsForCrew,
  type SharedAgentOwnEntry,
} from "./sharedAgents";

export type SidebarAgent = {
  name: string;
  handle: string;
  owner?: string;
  status?: CrewAgentStatus;
  online?: boolean;
  offlineReason?: string;
  shared?: boolean;
};

/** The agent lists the UI shows, from own connections and peer announcements. */
export function buildAgentRoster({
  connections,
  idsWithSecret,
  crewId,
  displayName,
  agentShare,
  ownSharedLabel,
  peerSharedAnnouncements,
}: {
  connections: ConnectionEntry[];
  /** Which connections have a saved key; never the keys themselves. */
  idsWithSecret: ReadonlySet<string>;
  crewId: string;
  displayName: string;
  agentShare: AgentShareSettings;
  ownSharedLabel: string | null;
  peerSharedAnnouncements: PeerSharedAnnouncements;
}) {
  // Shared agents visible in this room: own shared connections (per-
  // connection share flag + legacy single share) merged with peers'
  // per-agent announcements (freshness + dedupe in mergeSharedAgents).
  const ownSharedEntries: SharedAgentOwnEntry[] = [];
  for (const c of sharedConnectionsForCrew(connections, crewId)) {
    ownSharedEntries.push({
      owner: displayName,
      agent: agentDisplayName(c),
      handle: agentHandleFor(c, connections),
      model: c.model?.trim() || undefined,
      agentId: c.id,
    });
  }
  if (ownSharedLabel) {
    const ownConn = findOwnSharedConnection(connections, agentShare);
    ownSharedEntries.push({
      owner: displayName,
      agent: ownConn ? agentDisplayName(ownConn) : ownSharedLabel,
      handle: ownConn ? agentHandleFor(ownConn, connections) : undefined,
      model: ownConn?.model?.trim() || undefined,
      agentId: ownConn?.id,
    });
  }
  const sharedAgents = mergeSharedAgents(
    ownSharedEntries,
    Object.values(peerSharedAnnouncements),
  );
  const knownPeerAgentList = knownPeerAgents(
    Object.values(peerSharedAnnouncements),
  );
  // Peer-shared agents only (fresh and stale, with availability), for
  // the Agents & models room.
  const peerSharedAgentsForRoom = knownPeerAgentList
    .filter((s) => s.owner !== displayName)
    .map((s) => ({
      agent: s.agent,
      owner: s.owner,
      handle: s.handle,
      ...(s.model ? { model: s.model } : {}),
      online: s.online,
      ...(s.reason ? { offlineReason: s.reason } : {}),
    }));
  const localAgentConnections = connections.filter(
    (c) => c.kind === "llm" || c.kind === "agent",
  );
  // Picture bots are suggested to their owner only, never listed for the room.
  const pictureBots = pictureConnections(connections).filter(
    (c) =>
      (templateById(c.templateId ?? undefined)?.auth.type === "none" ||
        idsWithSecret.has(c.id)),
  );
  // `@img` is offered once some picture bot can be used.
  const anyPicture = pictureBots.some(isConnectionEnabled)
    ? [{ name: "img", handle: "img", kind: "pictures" as const }]
    : [];
  const localMentionAgents = [
    ...localAgentConnections.filter((c) => isConnectionRunnable(c)),
    ...pictureBots,
  ]
    .filter(isConnectionEnabled)
    .map((c) => ({
      name: agentDisplayName(c),
      handle: agentHandleFor(c, connections),
      kind: agentKindWord(c),
    }))
    .concat(anyPicture);
  // Agents shown as channel members: own llm/agent connections (even
  // when offline, with an honest reason) plus shared agents from peers
  // (fresh or stale, deduped by owner+name; local wins same identity).
  const sidebarAgents: SidebarAgent[] = [];
  const seenSidebarAgents = new Set<string>();
  const selfOwnerKey = displayName.trim().toLowerCase();
  for (const conn of localAgentConnections) {
    const agentName = agentDisplayName(conn);
    const key = `${selfOwnerKey}\u0000${agentName.toLowerCase()}`;
    if (seenSidebarAgents.has(key)) continue;
    seenSidebarAgents.add(key);
    const availability = connectionAvailability(
      conn,
      idsWithSecret.has(conn.id),
    );
    sidebarAgents.push({
      name: agentName,
      handle: agentHandleFor(conn, connections),
      online: availability.online,
      shared:
        (conn as ConnectionEntry & { shared?: boolean }).shared === true &&
        !isOwnerOnlyConnection(conn) &&
        isConnectionEnabled(conn) &&
        isConnectionRunnable(conn),
      ...(availability.reason ? { offlineReason: availability.reason } : {}),
    });
  }
  for (const shared of knownPeerAgentList) {
    const sharedOwnerKey = shared.owner.trim().toLowerCase();
    const key = shared.agentId
      ? `${sharedOwnerKey}\u0000id:${shared.agentId}`
      : `${sharedOwnerKey}\u0000${shared.agent.toLowerCase()}`;
    if (seenSidebarAgents.has(key)) continue;
    seenSidebarAgents.add(key);
    sidebarAgents.push({
      name: shared.agent,
      handle: shared.handle,
      owner: shared.owner,
      shared: true,
      online: shared.online,
      ...(shared.reason ? { offlineReason: shared.reason } : {}),
    });
  }
  return {
    sharedAgents,
    peerSharedAgentsForRoom,
    localMentionAgents,
    sidebarAgents,
  };
}
