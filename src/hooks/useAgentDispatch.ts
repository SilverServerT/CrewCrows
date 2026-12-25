import {
  useCallback,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { useAgentJobDesk } from "./useAgentJobDesk";
import type { useAgentJobIntake } from "./useAgentJobIntake";
import { startAgentJob, type AgentJobLineage } from "../lib/agentJobAuth";
import { buildCrewAgentJob, newAgentJobId } from "../lib/agentJobs";
import type { Session } from "../lib/invite";
import type { VdoBridge } from "../lib/vdo";

/** Build a job on this device, send it to the room and run it here if due. */
export function useAgentDispatch({
  channelIdRef,
  sessionRef,
  bridgeRef,
  agentJobLedgerRef,
  receiveAgentJob,
  setMediaNotice,
}: {
  channelIdRef: RefObject<string | null>;
  sessionRef: RefObject<Session>;
  bridgeRef: RefObject<VdoBridge | null>;
  agentJobLedgerRef: ReturnType<typeof useAgentJobDesk>["agentJobLedgerRef"];
  receiveAgentJob: ReturnType<typeof useAgentJobIntake>["receiveAgentJob"];
  setMediaNotice: Dispatch<SetStateAction<string | null>>;
}) {
  const dispatchAgentJob = useCallback(
    (
      lineage: AgentJobLineage,
      agent: string,
      prompt: string,
      targetOwner?: string,
    ) => {
      const job = buildCrewAgentJob({
        jobId: newAgentJobId(),
        from: sessionRef.current.displayName,
        agent,
        targetOwner,
        channelId: channelIdRef.current ?? undefined,
        prompt,
      });
      if (!job) return;
      agentJobLedgerRef.current.rememberOwn(job, lineage.provenance);
      // Run here too when this device owns the shared agent: dedupe by
      // jobId makes a room-echoed copy harmless, and own agents work even
      // if VDO doesn't loop sendData back to self.
      startAgentJob(job, lineage, {
        broadcast: (started) => {
          try {
            bridgeRef.current?.send({ sendData: { crewAgentJob: started } });
          } catch {
            setMediaNotice("Couldn't reach the shared agent right now.");
          }
        },
        receive: receiveAgentJob,
      });
    },
    [
      receiveAgentJob,
      agentJobLedgerRef,
      bridgeRef,
      channelIdRef,
      sessionRef,
      setMediaNotice,
    ],
  );

  return { dispatchAgentJob };
}
