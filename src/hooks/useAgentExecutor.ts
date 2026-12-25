import {
  useCallback,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { useAgentJobDesk } from "./useAgentJobDesk";
import { abortable } from "../lib/abortable";
import { AgentExecError } from "../lib/agentExec";
import { AGENT_STATUS_DETAIL_MAX_LENGTH } from "../lib/agentStatus";
import {
  isLocalLineage,
  isOwnerTyped,
  lineageMayRun,
  type AgentJobLineage,
} from "../lib/agentJobAuth";
import { agentHandleFor } from "../lib/agentHandles";
import {
  agentDisplayName,
  buildCrewAgentResult,
  type CrewAgentJob,
  type CrewAgentResult,
} from "../lib/agentJobs";
import { agentResultKey, placeOwnAgentResult } from "../lib/agentResults";
import {
  connectionAllowsEmptyModel,
  runAgentJobForConnection,
} from "../lib/agentRunner";
import type { AgentWorkItem } from "../lib/agentWork";
import { isClaudeCode, isOwnerOnlyConnection } from "../lib/claudeCode";
import { loadConnections, mcpConnectionsForJob,
  type ConnectionEntry,
} from "../lib/connections";
import { getSecret } from "../lib/connectionSecrets";
import type { Crew } from "../lib/crews";
import { localGpuBackend, prepareLocalGpuFor } from "../lib/localGpu";
import { buildSharedAgentDetail } from "../lib/sharedAgents";
import type { AskTool } from "../lib/toolQuestion";

type Desk = ReturnType<typeof useAgentJobDesk>;

/**
 * Run one accepted agent job with this device's keys and tools and send the
 * answer. The job's lineage decides what it gets.
 */
export function useAgentExecutor({
  shareResult,
  channelIdRef,
  crewRef,
  setMediaNotice,
  askTool,
  agentResultDedupeRef,
  agentJobLedgerRef,
  inCrewRef,
  sendAgentStatus,
  appendAgentResult,
  resolveJobConnection,
}: {
  shareResult: (result: CrewAgentResult) => void;
  channelIdRef: RefObject<string | null>;
  crewRef: RefObject<Crew>;
  setMediaNotice: Dispatch<SetStateAction<string | null>>;
  /** Asks the owner before a tool of a server set to "ask me first". */
  askTool: AskTool;
  // From useAgentJobDesk.
  agentResultDedupeRef: Desk["agentResultDedupeRef"];
  agentJobLedgerRef: Desk["agentJobLedgerRef"];
  inCrewRef: Desk["inCrewRef"];
  sendAgentStatus: Desk["sendAgentStatus"];
  appendAgentResult: Desk["appendAgentResult"];
  resolveJobConnection: Desk["resolveJobConnection"];
}) {
  const executeAgentJob = useCallback(
    async (
      job: CrewAgentJob,
      lineage: AgentJobLineage,
      // Name the job was accepted under: a rename while it waits or runs must
      // not change who answers it, or the asker drops the answer.
      selfName: string,
      // The board entry of this run; its signal is how the owner ends it.
      work: AgentWorkItem,
    ) => {
      const allConns = loadConnections();
      // Provenance comes ONLY from the call site — never from
      // job.from/job.origin, which remote peers control.
      const local = isLocalLineage(lineage);
      const conn = resolveJobConnection(job, lineage, selfName);
      if (!conn || !lineageMayRun(conn, lineage)) return;
      // A peer's job ends with the owner's stay in the crew.
      const abandoned = () => !local && !inCrewRef.current;
      const ownerOnly = isOwnerOnlyConnection(conn);
      const claudeCode = isClaudeCode(conn);
      // Peers list whoever sends a "shared:" detail as a shared agent.
      const statusDetail = ownerOnly
        ? `private agent ${agentDisplayName(conn)}`.slice(
            0,
            AGENT_STATUS_DETAIL_MAX_LENGTH,
          )
        : buildSharedAgentDetail({
            name: agentDisplayName(conn),
            handle: agentHandleFor(conn, allConns),
            model: conn.model,
            agentId: conn.id,
          });

      sendAgentStatus("thinking", statusDetail);
      let text = "";
      let errorText: string | undefined;
      if (!conn.model && !connectionAllowsEmptyModel(conn)) {
        errorText =
          "No model configured for this shared agent (set Model on its connection).";
      } else {
        try {
          // Enabled MCP connections on this device become tools the
          // model may call (OpenAI-compatible / Anthropic adapters).
          // MCP tools/secrets follow job provenance: remote shared-agent
          // jobs get none unless the owner explicitly allowed that connection.
          // Claude Code reads its own folder and gets none of Crew's tools.
          const mcpConnections = (
            claudeCode
              ? []
              : mcpConnectionsForJob(loadConnections(), local, crewRef.current.id)
          ).map((c) => ({ connection: c, secret: getSecret(c.id) }));
          if (localGpuBackend(conn) === "ollama") {
            // Share one GPU: evict locally loaded ComfyUI models first.
            await abortable(prepareLocalGpuFor(conn, allConns), work.signal);
          }
          // Left or ended while the GPU was made free: do not call the model.
          if (abandoned()) return;
          work.signal.throwIfAborted();
          if (!lineageMayRun(conn, lineage)) return;
          // Servers the owner allowed for the rest of this answer.
          const allowedServers = new Set<string>();
          const mayUseTool = async (
            server: ConnectionEntry,
            tool: string,
            args: Record<string, unknown>,
          ) => {
            if (allowedServers.has(server.id)) return true;
            const consent = await askTool(
              { agent: agentDisplayName(conn), server: server.name, tool, args },
              work.signal,
            );
            if (consent === "answer") allowedServers.add(server.id);
            return consent !== "no";
          };
          const run = runAgentJobForConnection(
            {
              connection: conn,
              secret: getSecret(conn.id),
              prompt: job.prompt,
              agentName: agentDisplayName(conn),
              crewName: crewRef.current.name,
              provenance: lineage.provenance,
              jobId: job.jobId,
              ownerTyped: isOwnerTyped(lineage),
            },
            {
              mcpConnections,
              mcpToolDeps: { mayUseTool },
              signal: work.signal,
            },
          );
          // Once ended, the queue moves on without waiting for a late reply.
          text = await abortable(run, work.signal);
        } catch (err) {
          errorText =
            err instanceof AgentExecError
              ? err.message
              : "The agent failed to run on this device.";
        }
      }
      // Left during the run: no status or answer.
      if (abandoned()) return;
      // Ended by the owner: the answer is discarded.
      if (work.signal.aborted) return sendAgentStatus("done", statusDetail);
      sendAgentStatus(errorText ? "error" : "done", statusDetail);
      // Errors never enter chat, so the owner is told why here.
      if (ownerOnly && errorText) setMediaNotice(errorText);
      const result = buildCrewAgentResult({
        jobId: job.jobId,
        from: agentDisplayName(conn),
        owner: selfName,
        handle: agentHandleFor(conn, allConns),
        model: conn.model?.trim() || undefined,
        channelId: job.channelId,
        public: conn.publicSpeech === true,
        text: errorText ? undefined : text,
        // Why (login, plan limit) is for the owner alone.
        error: ownerOnly && errorText ? "The agent couldn't answer." : errorText,
        hops: job.hops,
      });
      if (!result) return;
      agentResultDedupeRef.current.add(agentResultKey(result));
      shareResult(result);
      const placement = placeOwnAgentResult(
        result,
        agentJobLedgerRef.current.get(job.jobId),
        channelIdRef.current,
      );
      if (placement) appendAgentResult(result, placement);
    },
    [
      appendAgentResult,
      askTool,
      resolveJobConnection,
      sendAgentStatus,
      agentJobLedgerRef,
      agentResultDedupeRef,
      inCrewRef,
      shareResult,
      channelIdRef,
      crewRef,
      setMediaNotice,
    ],
  );

  return { executeAgentJob };
}
