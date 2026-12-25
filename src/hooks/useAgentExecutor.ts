import {
  useCallback,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { Channel } from "../config";
import type { useAgentJobDesk } from "./useAgentJobDesk";
import { abortable } from "../lib/abortable";
import { AgentExecError } from "../lib/agentExec";
import { AGENT_STATUS_DETAIL_MAX_LENGTH } from "../lib/agentStatus";
import {
  agentChatPeers,
  followUpLineage,
  isLocalLineage,
  isOwnerTyped,
  lineageMayRun,
  type AgentJobLineage,
} from "../lib/agentJobAuth";
import { agentHandleFor } from "../lib/agentHandles";
import {
  agentDisplayName,
  agentMatchesLabel,
  buildCrewAgentResult,
  nextJobAfterResult,
  type AgentShareSettings,
  type CrewAgentJob,
  type CrewAgentResult,
} from "../lib/agentJobs";
import { buildAgentRepoCallbacks } from "../lib/agentRepoCallbacks";
import { agentResultKey, placeOwnAgentResult } from "../lib/agentResults";
import {
  connectionAllowsEmptyModel,
  runAgentJobForConnection,
} from "../lib/agentRunner";
import {
  allowsAgentWriteTools,
  getBuildRoomAccess,
  type BuildRoomAccessMap,
} from "../lib/buildRoomAccess";
import type { AgentWorkItem } from "../lib/agentWork";
import { isClaudeCode, isOwnerOnlyConnection } from "../lib/claudeCode";
import { loadChatHistory, type ChatEntry } from "../lib/chatHistory";
import { loadConnections, mcpConnectionsForJob,
  type ConnectionEntry,
} from "../lib/connections";
import { getSecret } from "../lib/connectionSecrets";
import type { Crew } from "../lib/crews";
import { buildCrewRepoToolset } from "../lib/crewTools";
import type { CrewDesktop } from "../lib/desktop";
import type { Session } from "../lib/invite";
import {
  approvedKnowledge,
  KNOWLEDGE_FILES,
  knowledgeForJob,
  readKnowledge,
} from "../lib/knowledgeApproval";
import { localGpuBackend, prepareLocalGpuFor } from "../lib/localGpu";
import { buildPushedImagesPrompt } from "../lib/pushedImages";
import { buildSharedAgentDetail } from "../lib/sharedAgents";
import { buildSharedKnowledgePrompt } from "../lib/sharedKnowledge";
import { buildSkillCatalogPrompt } from "../lib/skillPrompt";
import type { AskTool } from "../lib/toolQuestion";
import type { VdoBridge } from "../lib/vdo";

type Desk = ReturnType<typeof useAgentJobDesk>;

/** Whether a chain step is aimed at an owner-only connection of this device. */
function isOwnersOwnStep(step: CrewAgentJob, selfName: string): boolean {
  if (step.targetOwner && step.targetOwner !== selfName) return false;
  return loadConnections().some(
    (c) => isOwnerOnlyConnection(c) && agentMatchesLabel(c, step.agent),
  );
}

/**
 * Run one accepted agent job with this device's keys, files and tools, send
 * the answer and continue its chain. The job's lineage decides what it gets.
 */
export function useAgentExecutor({
  desktop,
  bridgeRef,
  shareResult,
  channelIdRef,
  crewRef,
  customChannelsRef,
  sessionRef,
  buildRoomAccessRef,
  agentShareRef,
  appendChat,
  setMediaNotice,
  askTool,
  sharedAgentsRef,
  routeAgentChatRef,
  agentJobDedupeRef,
  agentResultDedupeRef,
  agentJobLedgerRef,
  inCrewRef,
  sendAgentStatus,
  appendAgentResult,
  resolveJobConnection,
  admitJob,
  jobStarted,
  takeFollowUp,
}: {
  desktop: CrewDesktop | null;
  bridgeRef: RefObject<VdoBridge | null>;
  shareResult: (result: CrewAgentResult) => void;
  channelIdRef: RefObject<string | null>;
  crewRef: RefObject<Crew>;
  customChannelsRef: RefObject<Channel[]>;
  sessionRef: RefObject<Session>;
  buildRoomAccessRef: RefObject<BuildRoomAccessMap>;
  agentShareRef: RefObject<AgentShareSettings>;
  appendChat: (entry: Omit<ChatEntry, "id">, channelId: string) => void;
  setMediaNotice: Dispatch<SetStateAction<string | null>>;
  /** Asks the owner before a tool of a server set to "ask me first". */
  askTool: AskTool;
  // From useAgentJobDesk.
  sharedAgentsRef: Desk["sharedAgentsRef"];
  routeAgentChatRef: Desk["routeAgentChatRef"];
  agentJobDedupeRef: Desk["agentJobDedupeRef"];
  agentResultDedupeRef: Desk["agentResultDedupeRef"];
  agentJobLedgerRef: Desk["agentJobLedgerRef"];
  inCrewRef: Desk["inCrewRef"];
  sendAgentStatus: Desk["sendAgentStatus"];
  appendAgentResult: Desk["appendAgentResult"];
  resolveJobConnection: Desk["resolveJobConnection"];
  admitJob: Desk["admitJob"];
  jobStarted: Desk["jobStarted"];
  takeFollowUp: Desk["takeFollowUp"];
}) {
  const executeAgentJob = useCallback(
    async function executeAgentJobSelf(
      job: CrewAgentJob,
      lineage: AgentJobLineage,
      // Name the job was accepted under: a rename while it waits or runs must
      // not change who answers it, or the asker drops the answer.
      selfName: string,
      // The board entry of this run; its signal is how the owner ends it.
      work: AgentWorkItem,
    ) {
      const allConns = loadConnections();
      // Provenance comes ONLY from the call site (local send path/chain) —
      // never from job.from/job.origin, which remote peers control.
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
          // jobs (and their chain follow-ups, which inherit local=false)
          // get none unless the owner explicitly allowed that connection.
          // Claude Code reads its own folder and gets none of Crew's tools.
          const mcpConnections = (
            claudeCode
              ? []
              : mcpConnectionsForJob(loadConnections(), local, crewRef.current.id)
          ).map((c) => ({ connection: c, secret: getSecret(c.id) }));
          // Build-room repo tools (opt-in per room on THIS device): the
          // agent job carries its origin channel; only code rooms with
          // owner-granted access expose the bound clone's tools.
          let builtinTools: ReturnType<typeof buildCrewRepoToolset> | undefined;
          let systemContext: string | undefined;
          const jobChannelId = job.channelId ?? channelIdRef.current ?? "";
          if (desktop && jobChannelId && !claudeCode) {
            const crewIdNow = crewRef.current.id;
            const room = [
              ...crewRef.current.channels,
              ...customChannelsRef.current,
            ].find((c) => c.id === jobChannelId);
            const access = getBuildRoomAccess(
              buildRoomAccessRef.current,
              crewIdNow,
              jobChannelId,
            );
            if (room?.mode === "code" && access.read) {
              const project = room.project;
              // The owner's own jobs follow only notes the owner approved.
              const notesRoom = { crewId: crewIdNow, channelId: jobChannelId };
              const [notes, agentsNotes] = await Promise.all(
                KNOWLEDGE_FILES.map(async (path) =>
                  knowledgeForJob({
                    local,
                    current: (await readKnowledge(desktop, notesRoom, path))
                      .text,
                    approved: approvedKnowledge(notesRoom, path),
                  }),
                ),
              );
              if (notes.unapproved || agentsNotes.unapproved) {
                setMediaNotice(
                  "Your agent ran without the project notes: approve them in the Agents tab first.",
                );
              }
              systemContext = buildSharedKnowledgePrompt({
                primary: notes.text,
                agents: agentsNotes.text,
              });
              let skillLibraryOn = false;
              try {
                const library = await desktop.getSkillLibrary();
                if (library.enabled) {
                  skillLibraryOn = true;
                  const catalog = buildSkillCatalogPrompt(library.skills);
                  if (catalog) {
                    systemContext = systemContext
                      ? `${systemContext}\n\n${catalog}`
                      : catalog;
                  }
                }
              } catch {
                // Skill library is optional; ignore status errors.
              }
              const agentNameNow = agentDisplayName(conn);
              const agentHandleNow = agentHandleFor(conn, allConns);
              const agentModelNow = conn.model?.trim() || undefined;
              const chatPeers = agentChatPeers(conn, sharedAgentsRef.current, {
                local,
                selfName: sessionRef.current.displayName,
                crewId: crewIdNow,
                agentShare: agentShareRef.current,
                connections: loadConnections(),
              });
              const canWriteTools = allowsAgentWriteTools(access, local);
              builtinTools = buildCrewRepoToolset({
                allowWrite: canWriteTools,
                chatPeers,
                callbacks: buildAgentRepoCallbacks({
                  desktop,
                  crewIdNow,
                  jobChannelId,
                  job,
                  lineage,
                  local,
                  project,
                  agentNameNow,
                  agentHandleNow,
                  agentModelNow,
                  skillLibraryOn,
                  canWriteTools,
                  appendChat,
                  bridgeRef,
                  channelIdRef,
                  sessionRef,
                  routeAgentChatRef,
                  inCrewRef,
                }),
              });
            }
            if (room?.mode === "code") {
              const pushedContext = buildPushedImagesPrompt(
                loadChatHistory(`${crewIdNow}:${jobChannelId}`),
                room.project?.repoUrl,
              );
              if (pushedContext) {
                systemContext = systemContext
                  ? `${systemContext}\n\n${pushedContext}`
                  : pushedContext;
              }
            }
          }
          if (localGpuBackend(conn) === "ollama") {
            // Share one GPU: evict locally loaded ComfyUI models first.
            await abortable(prepareLocalGpuFor(conn, allConns), work.signal);
          }
          // Left or ended while the tools were gathered: do not call the model.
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
              ...(systemContext ? { systemContext } : {}),
              provenance: lineage.provenance,
              jobId: job.jobId,
              ownerTyped: isOwnerTyped(lineage),
            },
            {
              mcpConnections,
              mcpToolDeps: { mayUseTool },
              ...(builtinTools ? { builtinTools } : {}),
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
      // Left during the run: no status, answer or chain step.
      if (abandoned()) return;
      // Ended by the owner: the answer is discarded and no chain step follows.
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
      if (!errorText) {
        const next = nextJobAfterResult(job, text);
        if (next && takeFollowUp(lineage)) {
          // Chain steps keep the lineage of the job that started them, but
          // nobody typed them.
          const stepLineage = followUpLineage(lineage);
          const nextConn = resolveJobConnection(next, stepLineage, selfName);
          if (nextConn && !admitJob(lineage)) return;
          if (!nextConn && local && isOwnersOwnStep(next, selfName)) {
            setMediaNotice(
              `${next.agent} only answers messages you type, so that follow-up step was skipped.`,
            );
          }
          agentJobLedgerRef.current.rememberOwn(next, stepLineage.provenance);
          if (nextConn) {
            agentJobLedgerRef.current.markRunHere(next.jobId, selfName);
            agentJobDedupeRef.current.add(next.jobId);
          }
          try {
            bridgeRef.current?.send({ sendData: { crewAgentJob: next } });
          } catch {
            // Chain follow-up is best-effort.
          }
          if (nextConn) {
            // Local/eligible shared chain: execute inline instead of relying
            // on VDO loopback delivery of our own job envelope back to this
            // client (rig-verified lossy). Dedupe first so loopback is ignored.
            jobStarted(lineage);
            work.step({ job: next, conn: nextConn });
            await executeAgentJobSelf(next, stepLineage, selfName, work);
          }
        }
      }
    },
    [
      admitJob,
      appendAgentResult,
      appendChat,
      askTool,
      desktop,
      jobStarted,
      resolveJobConnection,
      sendAgentStatus,
      takeFollowUp,
      agentJobDedupeRef,
      agentJobLedgerRef,
      agentResultDedupeRef,
      agentShareRef,
      inCrewRef,
      routeAgentChatRef,
      sharedAgentsRef,
      bridgeRef,
      shareResult,
      buildRoomAccessRef,
      channelIdRef,
      crewRef,
      customChannelsRef,
      sessionRef,
      setMediaNotice,
    ],
  );

  return { executeAgentJob };
}
