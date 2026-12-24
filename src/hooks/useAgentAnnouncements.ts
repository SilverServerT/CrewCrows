import { useEffect, type RefObject } from "react";
import type { useAgentJobDesk } from "./useAgentJobDesk";
import type { Channel } from "../config";
import type { AgentShareSettings } from "../lib/agentJobs";
import { connectionSharedDetail, ownSharedDetail } from "../lib/agentPresence";
import { loadConnections } from "../lib/connections";
import type { Crew } from "../lib/crews";
import { sharedConnectionsForCrew } from "../lib/sharedAgents";

/** Keep telling the room which agents this device shares. */
export function useAgentAnnouncements({
  ownSharedLabel,
  agentShareRef,
  channel,
  crewId,
  crewRef,
  sendAgentStatus,
}: {
  ownSharedLabel: string | null;
  agentShareRef: RefObject<AgentShareSettings>;
  channel: Channel | null;
  crewId: string;
  crewRef: RefObject<Crew>;
  sendAgentStatus: ReturnType<typeof useAgentJobDesk>["sendAgentStatus"];
}) {
  // Re-announce our shared agent periodically while in a channel:
  // a one-shot join announcement is lost for anyone who joins later
  // (rig-verified), and enabling share mid-session must also announce.
  useEffect(() => {
    if (!ownSharedLabel || !channel) return;
    const detail = ownSharedDetail(ownSharedLabel, agentShareRef.current);
    sendAgentStatus("thinking", detail);
    const interval = window.setInterval(() => {
      sendAgentStatus("thinking", detail);
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [ownSharedLabel, channel, sendAgentStatus, agentShareRef]);

  // Ancestor of per-agent sharing: announce every connection with the
  // share flag set (multiple shared agents per device supported).
  const sharedConnectionsSig = sharedConnectionsForCrew(
    loadConnections(),
    crewId,
  )
    .map((c) => connectionSharedDetail(c))
    .sort()
    .join("\u0001");
  useEffect(() => {
    if (!channel) return;
    const details = sharedConnectionsForCrew(
      loadConnections(),
      crewRef.current.id,
    ).map((c) => connectionSharedDetail(c));
    if (details.length === 0) return;
    const announce = () => {
      for (const detail of details) sendAgentStatus("thinking", detail);
    };
    announce();
    const interval = window.setInterval(announce, 15_000);
    return () => window.clearInterval(interval);
  }, [sharedConnectionsSig, channel, sendAgentStatus, crewRef]);
}
