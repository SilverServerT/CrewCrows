import { useCallback, useEffect, useState, type RefObject } from "react";
import type { CrewAgentResult } from "../lib/agentJobs";
import { createResultOutbox } from "../lib/agentResultOutbox";
import type { VdoBridge, VdoPeer } from "../lib/vdo";

/** Shares agent answers, also those that are ready during a room switch. */
export function useAgentResultOutbox(
  bridgeRef: RefObject<VdoBridge | null>,
  peers: readonly VdoPeer[],
): (result: CrewAgentResult) => void {
  const [outbox] = useState(() => createResultOutbox());
  const send = useCallback(
    (result: CrewAgentResult, uuid?: string) => {
      try {
        bridgeRef.current?.send({
          sendData: { crewAgentResult: result },
          ...(uuid ? { UUID: uuid } : {}),
        });
      } catch {
        // Best effort: chat catch-up brings the answer later.
      }
    },
    [bridgeRef],
  );
  useEffect(() => {
    for (const { result, uuid } of outbox.peersChanged(peers)) send(result, uuid);
  }, [outbox, peers, send]);
  return useCallback(
    (result: CrewAgentResult) => {
      send(result);
      outbox.sent(result);
    },
    [outbox, send],
  );
}
