import {
  useCallback,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { AgentDispatchContext } from "./useAgentChat";
import type { useAgentJobDesk } from "./useAgentJobDesk";
import type { useAgentJobIntake } from "./useAgentJobIntake";
import {
  LOCAL_LINEAGE,
  startAgentJob,
  type AgentJobLineage,
} from "../lib/agentJobAuth";
import { buildCrewAgentJob, newAgentJobId } from "../lib/agentJobs";
import type { ChatEntry } from "../lib/chatHistory";
import type { Session } from "../lib/invite";
import type { VdoBridge } from "../lib/vdo";

/** Build a job on this device, send it to the room and run it here if due. */
export function useAgentDispatch({
  channelIdRef,
  sessionRef,
  bridgeRef,
  appendChat,
  agentJobLedgerRef,
  receiveAgentJob,
  setMediaNotice,
}: {
  channelIdRef: RefObject<string | null>;
  sessionRef: RefObject<Session>;
  bridgeRef: RefObject<VdoBridge | null>;
  appendChat: (entry: Omit<ChatEntry, "id">, channelId: string) => void;
  agentJobLedgerRef: ReturnType<typeof useAgentJobDesk>["agentJobLedgerRef"];
  receiveAgentJob: ReturnType<typeof useAgentJobIntake>["receiveAgentJob"];
  setMediaNotice: Dispatch<SetStateAction<string | null>>;
}) {
  const dispatchAgentJob = useCallback(
    (
      lineage: AgentJobLineage,
      agent: string,
      prompt: string,
      chainStep?: { agent: string; prompt: string; targetOwner?: string },
      echo = true,
      targetOwner?: string,
      context?: AgentDispatchContext,
    ) => {
      const channelId = context?.channelId ?? channelIdRef.current;
      const job = buildCrewAgentJob({
        jobId: newAgentJobId(),
        from: context?.from ?? sessionRef.current.displayName,
        origin: context?.origin,
        agent,
        targetOwner,
        channelId: channelId ?? undefined,
        prompt,
        hops: context?.hops ?? 0,
        chain: chainStep ? [chainStep] : undefined,
      });
      if (!job) return;
      if (echo && channelId) {
        appendChat(
          {
            text: `[${agent}] ${prompt}`,
            from: sessionRef.current.displayName,
            self: true,
            time: job.ts,
          },
          channelId,
        );
      }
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
      appendChat,
      receiveAgentJob,
      agentJobLedgerRef,
      bridgeRef,
      channelIdRef,
      sessionRef,
      setMediaNotice,
    ],
  );

  const sendAgentJob = useCallback(
    (
      agent: string,
      prompt: string,
      chainStep?: { agent: string; prompt: string; targetOwner?: string },
      targetOwner?: string,
    ) =>
      dispatchAgentJob(LOCAL_LINEAGE, agent, prompt, chainStep, true, targetOwner),
    [dispatchAgentJob],
  );

  return { dispatchAgentJob, sendAgentJob };
}
