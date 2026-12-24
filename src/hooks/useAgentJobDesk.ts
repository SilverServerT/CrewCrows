import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import {
  createJobQueue,
  createThrottle,
  LIMIT_NOTICE_GAP_MS,
  LIMIT_STATUS_GAP_MS,
  RemoteJobLimiter,
} from "../lib/agentJobLimits";
import {
  isLocalLineage,
  isOwnerTyped,
  resolveAgentJobConnection,
  type AgentJobLineage,
  type RouteAgentChat,
} from "../lib/agentJobAuth";
import {
  IdDedupe,
  type AgentShareSettings,
  type CrewAgentJob,
  type CrewAgentResult,
} from "../lib/agentJobs";
import { AgentJobLedger, type AgentResultPlacement } from "../lib/agentResults";
import type { ChatEntry } from "../lib/chatHistory";
import { sweepWhenLeft } from "../lib/agentWork";
import { loadConnections } from "../lib/connections";
import type { Crew } from "../lib/crews";
import type { Session } from "../lib/invite";
import type { UiSoundEvent } from "../lib/uiSounds";
import type { VdoBridge } from "../lib/vdo";

/**
 * Per device and app run, not per shell: switching crews must not reset what
 * others have used up.
 */
export const remoteJobLimiter = new RemoteJobLimiter();
const allowLimitNotice = createThrottle(LIMIT_NOTICE_GAP_MS);
const allowLimitStatus = createThrottle(LIMIT_STATUS_GAP_MS);

/**
 * What every agent job needs on this device: the job records, status and
 * result output, the connection choice and the limits on other people's jobs.
 */
export function useAgentJobDesk({
  bridgeRef,
  sessionRef,
  crewRef,
  agentShareRef,
  appendChat,
  playSound,
  setMediaNotice,
}: {
  bridgeRef: RefObject<VdoBridge | null>;
  sessionRef: RefObject<Session>;
  crewRef: RefObject<Crew>;
  agentShareRef: RefObject<AgentShareSettings>;
  appendChat: (entry: Omit<ChatEntry, "id">, channelId: string) => void;
  playSound: (event: UiSoundEvent) => void;
  setMediaNotice: Dispatch<SetStateAction<string | null>>;
}) {
  const lastAgentAnswerRef = useRef<
    Record<string, { agent: string; owner?: string; ts: number }>
  >({});
  const sharedAgentsRef = useRef<
    Array<{ agent: string; owner: string; handle: string }>
  >([]);

  const agentJobDedupeRef = useRef(new IdDedupe());
  const agentResultDedupeRef = useRef(new IdDedupe());
  // Jobs sent by THIS device (their room echoes must not be re-evaluated as
  // remote jobs) and jobs received from peers. Decides what a result may do.
  const agentJobLedgerRef = useRef(new AgentJobLedger());
  const agentSpeechRef = useRef<((result: CrewAgentResult) => void) | null>(
    null,
  );
  const routeAgentChatRef = useRef<RouteAgentChat>(null);
  // False once this crew's shell is gone (crew switch, leaving the server).
  // Changing rooms keeps it. Set again on a StrictMode remount.
  const inCrewRef = useRef(true);
  useEffect(() => {
    inCrewRef.current = true;
    return () => {
      inCrewRef.current = false;
    };
  }, []);
  // Leaving also stops what already runs for others, and drops what waits.
  useEffect(() => () => sweepWhenLeft(inCrewRef), []);
  // One job runs at a time; the owner's jobs go before waiting jobs of others.
  const agentQueueRef = useRef(createJobQueue());

  const sendAgentStatus = useCallback(
    (kind: "thinking" | "working" | "done" | "error", detail: string) => {
      try {
        bridgeRef.current?.send({
          sendData: {
            crewAgentStatus: {
              from: sessionRef.current.displayName,
              kind,
              detail,
              ts: Date.now(),
            },
          },
        });
      } catch {
        // Transport not ready; status is best-effort presence.
      }
    },
    [bridgeRef, sessionRef],
  );

  const appendAgentResult = useCallback(
    (result: CrewAgentResult, placement: AgentResultPlacement) => {
      const { channelId, executedHere, followUp } = placement;
      // Follow-up window: remember which agent last answered this user here.
      if (followUp) {
        lastAgentAnswerRef.current[channelId] = {
          agent: result.from,
          owner: result.owner,
          ts: Date.now(),
        };
      }
      appendChat(
        {
          text: result.text,
          // Owner name with an AI badge in chat; the speaking agent/model
          // rides along as metadata so we still know which one answered.
          from: result.owner || result.from,
          agent: {
            name: result.from,
            ...(result.handle ? { handle: result.handle } : {}),
            ...(result.model ? { model: result.model } : {}),
          },
          self: false,
          time: result.ts,
        },
        channelId,
      );
      if (executedHere) {
        playSound("whisper");
        agentSpeechRef.current?.(result);
      }
    },
    [appendChat, playSound],
  );

  /** The connection that runs this job here, if any. */
  const resolveJobConnection = useCallback(
    (job: CrewAgentJob, lineage: AgentJobLineage, selfName: string) =>
      resolveAgentJobConnection(job, {
        local: isLocalLineage(lineage),
        typed: isOwnerTyped(lineage),
        selfName,
        crewId: crewRef.current.id,
        agentShare: agentShareRef.current,
        connections: loadConnections(),
      }),
    [agentShareRef, crewRef],
  );

  /** Tell the owner and the room, both rarely: peers decide how often. */
  const reportJobLimit = useCallback(
    (what: string) => {
      if (allowLimitNotice()) setMediaNotice(`Agent requests from others: ${what}`);
      if (allowLimitStatus()) {
        sendAgentStatus("error", "Agent request limit reached. Try again later.");
      }
    },
    [sendAgentStatus, setMediaNotice],
  );

  /** Reserve a run on this device. The owner's own jobs are never limited. */
  const admitJob = useCallback(
    (lineage: AgentJobLineage): boolean => {
      if (isLocalLineage(lineage)) return true;
      const answer = remoteJobLimiter.admit(lineage.rootId);
      if (answer === "queue-full") {
        reportJobLimit("too many are waiting, new ones are refused.");
      } else if (answer === "hourly-limit") {
        reportJobLimit("the hourly limit is reached, new ones are refused.");
      }
      return answer === "ok";
    },
    [reportJobLimit],
  );

  const jobStarted = useCallback((lineage: AgentJobLineage) => {
    if (!isLocalLineage(lineage)) remoteJobLimiter.started();
  }, []);

  /** An admitted job will not run here after all. */
  const jobDropped = useCallback((lineage: AgentJobLineage) => {
    if (!isLocalLineage(lineage)) remoteJobLimiter.dropped(lineage.rootId);
  }, []);

  /** Charge a relay or chain step to the request that caused it. */
  const takeFollowUp = useCallback(
    (lineage: AgentJobLineage): boolean => {
      if (isLocalLineage(lineage)) return true;
      if (remoteJobLimiter.takeFollowUp(lineage.rootId)) return true;
      reportJobLimit("one request used up its follow-ups and was stopped.");
      return false;
    },
    [reportJobLimit],
  );

  return {
    lastAgentAnswerRef,
    sharedAgentsRef,
    agentJobDedupeRef,
    agentResultDedupeRef,
    agentJobLedgerRef,
    agentSpeechRef,
    routeAgentChatRef,
    agentQueueRef,
    inCrewRef,
    sendAgentStatus,
    appendAgentResult,
    resolveJobConnection,
    admitJob,
    jobStarted,
    jobDropped,
    takeFollowUp,
  };
}
