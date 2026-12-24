import { useEffect, useState } from "react";
import type { PeerSharedAnnouncements } from "../lib/agentPresence";
import type { CrewAgentStatus } from "../lib/agentStatus";

const FRESHNESS_TICK_MS = 30_000;

/** What peers report about their agents. Ephemeral, never history. */
export function useAgentPresence() {
  // Peers' agent activity (crewAgentStatus pipe), keyed by sender
  // display name; ephemeral roster badges only, never history.
  const [agentStatusByFrom, setAgentStatusByFrom] = useState<
    Record<string, CrewAgentStatus>
  >({});
  // Per-agent shared announcements from peers (a peer may share several
  // agents; keyed by owner+agent). Freshness is handled by mergeSharedAgents.
  const [peerSharedAnnouncements, setPeerSharedAnnouncements] =
    useState<PeerSharedAnnouncements>({});
  // Peer agents and their status expire by age, which only a render notices.
  // In a quiet room nothing else renders, so do it on a slow clock.
  const [, setFreshnessTick] = useState(0);
  useEffect(() => {
    const interval = window.setInterval(
      () => setFreshnessTick((n) => n + 1),
      FRESHNESS_TICK_MS,
    );
    return () => window.clearInterval(interval);
  }, []);

  return {
    agentStatusByFrom,
    setAgentStatusByFrom,
    peerSharedAnnouncements,
    setPeerSharedAnnouncements,
  };
}
