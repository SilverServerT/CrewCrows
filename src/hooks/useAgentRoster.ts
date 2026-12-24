import { useEffect } from "react";
import type { useAgentJobDesk } from "./useAgentJobDesk";
import type { AgentShareSettings } from "../lib/agentJobs";
import type { PeerSharedAnnouncements } from "../lib/agentPresence";
import { buildAgentRoster } from "../lib/agentRoster";
import { loadConnections } from "../lib/connections";
import { connectionIdsWithSecret } from "../lib/connectionSecrets";

/**
 * The agent lists of this render, and the ref that routing and running jobs
 * read them from.
 */
export function useAgentRoster({
  crewId,
  displayName,
  agentShare,
  ownSharedLabel,
  peerSharedAnnouncements,
  sharedAgentsRef,
}: {
  crewId: string;
  displayName: string;
  agentShare: AgentShareSettings;
  ownSharedLabel: string | null;
  peerSharedAnnouncements: PeerSharedAnnouncements;
  sharedAgentsRef: ReturnType<typeof useAgentJobDesk>["sharedAgentsRef"];
}) {
  const roster = buildAgentRoster({
    connections: loadConnections(),
    idsWithSecret: connectionIdsWithSecret(),
    crewId,
    displayName,
    agentShare,
    ownSharedLabel,
    peerSharedAnnouncements,
  });
  const { sharedAgents } = roster;

  // Keep the ref used by sendChat (defined earlier) in sync with the
  // current shared-agent list without reading a ref during render.
  const sharedAgentsKey = sharedAgents
    .map(
      (s) =>
        `${s.owner}\u0000${s.agentId ?? s.agent}\u0000${s.agent}\u0000${s.handle}\u0000${s.model ?? ""}`,
    )
    .join("\u0001");
  useEffect(() => {
    sharedAgentsRef.current = sharedAgents;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedAgentsKey]);

  return roster;
}
