import { useCallback, type RefObject } from "react";
import type { useAgentExecutor } from "./useAgentExecutor";
import type { useAgentJobDesk } from "./useAgentJobDesk";
import { createKeyedThrottle } from "../lib/agentJobLimits";
import {
  acceptAgentJob,
  isLocalLineage,
  type AgentJobLineage,
} from "../lib/agentJobAuth";
import {
  agentDisplayName,
  agentHandleFor,
  buildCrewAgentResult,
  type CrewAgentJob,
  type CrewAgentResult,
} from "../lib/agentJobs";
import { agentResultKey, placePeerAgentResult } from "../lib/agentResults";
import type { ChatEntry } from "../lib/chatHistory";
import type { ConnectionEntry } from "../lib/connections";
import type { Session } from "../lib/invite";
import {
  AGENT_REFUSAL_TEXT,
  REFUSAL_LIMITS,
  type AgentVersionGate,
} from "../lib/peerVersion";
import type { VdoBridge } from "../lib/vdo";

/** Per app run, not per shell, like the other limits on peers. */
const allowVersionRefusal = createKeyedThrottle(REFUSAL_LIMITS);

type Desk = ReturnType<typeof useAgentJobDesk>;

/**
 * Where jobs and results enter: accept, refuse or queue a job, and check a
 * peer's result before it is shown.
 */
export function useAgentJobIntake({
  sessionRef,
  bridgeRef,
  appendChat,
  executeAgentJob,
  agentJobDedupeRef,
  agentResultDedupeRef,
  agentJobLedgerRef,
  agentQueueRef,
  inCrewRef,
  resolveJobConnection,
  admitJob,
  jobStarted,
  jobDropped,
  appendAgentResult,
}: {
  sessionRef: RefObject<Session>;
  bridgeRef: RefObject<VdoBridge | null>;
  appendChat: (entry: Omit<ChatEntry, "id">, channelId: string) => void;
  executeAgentJob: ReturnType<typeof useAgentExecutor>["executeAgentJob"];
  // From useAgentJobDesk.
  agentJobDedupeRef: Desk["agentJobDedupeRef"];
  agentResultDedupeRef: Desk["agentResultDedupeRef"];
  agentJobLedgerRef: Desk["agentJobLedgerRef"];
  agentQueueRef: Desk["agentQueueRef"];
  inCrewRef: Desk["inCrewRef"];
  resolveJobConnection: Desk["resolveJobConnection"];
  admitJob: Desk["admitJob"];
  jobStarted: Desk["jobStarted"];
  jobDropped: Desk["jobDropped"];
  appendAgentResult: Desk["appendAgentResult"];
}) {
  /** Tell a peer in chat why its job does not run here. */
  const refuseAgentJob = useCallback(
    (
      job: CrewAgentJob,
      conn: ConnectionEntry,
      selfName: string,
      reason: keyof typeof AGENT_REFUSAL_TEXT,
      connection: string | null,
    ) => {
      const { channelId } = job;
      if (!channelId || !allowVersionRefusal(connection ?? "")) return;
      const result = buildCrewAgentResult({
        jobId: job.jobId,
        from: agentDisplayName(conn),
        owner: selfName,
        handle: agentHandleFor(conn),
        channelId,
        text: AGENT_REFUSAL_TEXT[reason],
        hops: job.hops,
      });
      if (!result) return;
      agentResultDedupeRef.current.add(agentResultKey(result));
      try {
        bridgeRef.current?.send({ sendData: { crewAgentResult: result } });
      } catch {
        // Best-effort, like every result.
      }
      // Shown here too, but it is no agent answer: no chime and no speech.
      const { from: name, handle, owner, text, ts } = result;
      appendChat(
        {
          text,
          from: owner,
          agent: { name, ...(handle ? { handle } : {}) },
          self: false,
          time: ts,
        },
        channelId,
      );
    },
    [appendChat, agentResultDedupeRef, bridgeRef],
  );

  /**
   * Queue a job if it runs here; false when it was not accepted. For a peer's
   * job, `versionGate` is the version check of the `connection` it came on.
   * A peer's job is dropped silently once the owner has left the crew.
   */
  const receiveAgentJob = useCallback(
    (
      job: CrewAgentJob,
      lineage: AgentJobLineage,
      versionGate?: AgentVersionGate,
      connection: string | null = null,
    ): boolean => {
      const abandoned = () => !isLocalLineage(lineage) && !inCrewRef.current;
      if (abandoned()) return false;
      const selfName = sessionRef.current.displayName;
      const accepted = acceptAgentJob(job, lineage, versionGate, {
        isNew: (jobId) => agentJobDedupeRef.current.add(jobId),
        resolve: () => resolveJobConnection(job, lineage, selfName),
        refuse: (conn, reason) =>
          refuseAgentJob(job, conn, selfName, reason, connection),
        admit: admitJob,
      });
      if (!accepted) return false;
      // Marked before it queues, so a result in our name is refused already.
      agentJobLedgerRef.current.markRunHere(job.jobId, selfName);
      agentQueueRef.current.add(isLocalLineage(lineage), async () => {
        if (abandoned()) return jobDropped(lineage);
        jobStarted(lineage);
        return executeAgentJob(job, lineage, selfName);
      });
      return true;
    },
    [
      admitJob,
      executeAgentJob,
      jobDropped,
      jobStarted,
      refuseAgentJob,
      resolveJobConnection,
      agentJobDedupeRef,
      agentJobLedgerRef,
      agentQueueRef,
      inCrewRef,
      sessionRef,
    ],
  );

  const receiveAgentResult = useCallback(
    (result: CrewAgentResult, currentChannelId: string) => {
      const placement = placePeerAgentResult(result, {
        known: agentJobLedgerRef.current.get(result.jobId),
        ranHereAs: agentJobLedgerRef.current.ranHereAs(result.jobId),
        selfName: sessionRef.current.displayName,
        currentChannelId,
      });
      // Validate before deduping: a dropped result must not block the real one.
      if (!placement) return;
      if (!agentResultDedupeRef.current.add(agentResultKey(result))) return;
      appendAgentResult(result, placement);
    },
    [appendAgentResult, agentJobLedgerRef, agentResultDedupeRef, sessionRef],
  );

  return { receiveAgentJob, receiveAgentResult };
}
