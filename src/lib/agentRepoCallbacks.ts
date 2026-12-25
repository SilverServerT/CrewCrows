import type { RoomProject } from "../config";
import {
  relayAgentChat,
  type AgentJobLineage,
  type RouteAgentChat,
} from "./agentJobAuth";
import type { CrewAgentJob } from "./agentJobs";
import type { ChatEntry } from "./chatHistory";
import { newChatUid } from "./chatSync";
import type { buildCrewRepoToolset } from "./crewTools";
import type { CrewDesktop } from "./desktop";
import type { Session } from "./invite";
import {
  approveOwnKnowledgeWrite,
  isKnowledgeFile,
  readKnowledge,
} from "./knowledgeApproval";
import { projectStatusSummary } from "./projectBind";
import { parseCommandLine } from "./roomProject";
import type { VdoBridge } from "./vdo";

type RepoToolCallbacks = Parameters<
  typeof buildCrewRepoToolset
>[0]["callbacks"];

/**
 * What the repo tools of one agent job do on this device. Everything about
 * the job is fixed when it starts; the refs are read when a tool is called.
 */
export function buildAgentRepoCallbacks({
  desktop,
  crewIdNow,
  jobChannelId,
  job,
  lineage,
  local,
  notesRoom,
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
}: {
  desktop: CrewDesktop;
  crewIdNow: string;
  jobChannelId: string;
  job: CrewAgentJob;
  lineage: AgentJobLineage;
  local: boolean;
  notesRoom: { crewId: string; channelId: string };
  project: RoomProject | undefined;
  agentNameNow: string;
  agentHandleNow: string;
  agentModelNow: string | undefined;
  skillLibraryOn: boolean;
  canWriteTools: boolean;
  appendChat: (entry: Omit<ChatEntry, "id">, channelId: string) => void;
  bridgeRef: { readonly current: VdoBridge | null };
  channelIdRef: { readonly current: string | null };
  sessionRef: { readonly current: Session };
  routeAgentChatRef: { readonly current: RouteAgentChat | null };
  inCrewRef: { readonly current: boolean };
}): RepoToolCallbacks {
  /** A peer's job may not change or post anything once the owner left. */
  const whileInCrew =
    <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    async (...args: A) =>
      local || inCrewRef.current
        ? call(...args)
        : { ok: false as const, error: "The owner has left this crew." };
  return {
    status: async () => {
      const r = await desktop.getProjectStatus(
        crewIdNow,
        jobChannelId,
      );
      if (!r.ok) return { ok: false, error: r.error };
      if (!r.status) {
        return {
          ok: false,
          error:
            "No local repo is bound for this room on this device.",
        };
      }
      return { ok: true, text: projectStatusSummary(r.status) };
    },
    listFiles: async (relPath) => {
      const r = await desktop.listProjectFiles(
        crewIdNow,
        jobChannelId,
        relPath,
      );
      if (!r.ok) return { ok: false, error: r.error };
      return {
        ok: true,
        entries: r.entries,
        truncated: r.truncated,
      };
    },
    readFile: async (relPath) => {
      const r = await desktop.readProjectFile(
        crewIdNow,
        jobChannelId,
        relPath,
      );
      if (!r.ok) return { ok: false, error: r.error };
      return {
        ok: true,
        text: r.text,
        truncated: r.truncated,
      };
    },
    log: async (limit?: number) => {
      const r = await desktop.logProject(
        crewIdNow,
        jobChannelId,
        limit,
      );
      return r.ok
        ? { ok: true as const, entries: r.commits }
        : { ok: false as const, error: r.error };
    },
    chat: whileInCrew(async (message: string) => {
      const from = sessionRef.current.displayName;
      const uid = newChatUid();
      const meta = {
        name: agentNameNow,
        ...(agentHandleNow ? { handle: agentHandleNow } : {}),
        ...(agentModelNow ? { model: agentModelNow } : {}),
      };
      appendChat(
        {
          text: message,
          from,
          agent: meta,
          self: false,
          time: Date.now(),
          uid,
        },
        jobChannelId,
      );
      if (channelIdRef.current === jobChannelId) {
        try {
          bridgeRef.current?.send({
            sendData: {
              crewChat: { text: message, from, uid, agent: meta },
            },
          });
        } catch {
          // Saved locally; live broadcast is best-effort.
        }
      }
      return {
        ok: true as const,
        text: relayAgentChat(
          {
            job,
            lineage,
            message,
            channelId: jobChannelId,
            fromAgent: {
              name: agentNameNow,
              owner: from,
              handle: agentHandleNow,
            },
          },
          routeAgentChatRef.current,
        ),
      };
    }),
    ...(skillLibraryOn
      ? {
          listSkills: async () => {
            const status = await desktop.getSkillLibrary();
            if (!status.enabled) {
              return {
                ok: false as const,
                error:
                  "Skill library is off on this device — enable it in Settings → Skills.",
              };
            }
            return {
              ok: true as const,
              skills: status.skills.map((s) => ({
                name: s.name,
                description: s.description,
                category: s.category,
                path: s.path,
              })),
            };
          },
          readSkill: async (name: string) => {
            const r = await desktop.readSkill(name);
            return r.ok
              ? {
                  ok: true as const,
                  name: r.name,
                  category: r.category,
                  description: r.description,
                  text: r.text,
                  ...(r.truncated ? { truncated: true } : {}),
                }
              : { ok: false as const, error: r.error };
          },
        }
      : {}),
    ...(canWriteTools
      ? {
          writeFile: whileInCrew(async (
            relPath: string,
            content: string,
            base?: string,
          ) => {
            const startedFrom =
              base ??
              (local && isKnowledgeFile(relPath)
                ? (await readKnowledge(desktop, notesRoom, relPath))
                    .text
                : null);
            const r = await desktop.writeProjectFile(
              crewIdNow,
              jobChannelId,
              relPath,
              content,
            );
            if (r.ok) {
              approveOwnKnowledgeWrite({
                local,
                room: notesRoom,
                path: relPath,
                base: startedFrom,
                content,
              });
            }
            return r.ok
              ? { ok: true as const, path: r.path }
              : { ok: false as const, error: r.error };
          }),
          runBuild: whileInCrew(async () => {
            if (!project?.buildCommand) {
              return {
                ok: false as const,
                error:
                  "No build command is configured for this room.",
              };
            }
            const parsed = parseCommandLine(
              project.buildCommand,
            );
            if (!parsed.ok) {
              return { ok: false as const, error: parsed.error };
            }
            const r = await desktop.runProjectBuild(
              crewIdNow,
              jobChannelId,
              parsed.argv,
            );
            if (!r.ok) {
              return { ok: false as const, error: r.error };
            }
            return {
              ok: true as const,
              passed: r.passed,
              exitCode: r.exitCode,
              timedOut: r.timedOut,
              output: r.output,
            };
          }),
          commit: whileInCrew(async (message: string) => {
            const r = await desktop.commitProject(
              crewIdNow,
              jobChannelId,
              message,
            );
            return r.ok
              ? {
                  ok: true as const,
                  clean: r.clean,
                  head: r.head,
                  subject: r.subject,
                  files: r.files,
                  ...(r.skipped ? { skipped: r.skipped } : {}),
                }
              : { ok: false as const, error: r.error };
          }),
          push: whileInCrew(async () => {
            const r = await desktop.pushProjectBranch(
              crewIdNow,
              jobChannelId,
            );
            return r.ok
              ? {
                  ok: true as const,
                  remote: r.remote,
                  branch: r.branch,
                  head: r.head,
                }
              : { ok: false as const, error: r.error };
          }),
          pull: whileInCrew(async () => {
            const r = await desktop.pullProjectBranch(
              crewIdNow,
              jobChannelId,
            );
            return r.ok
              ? { ok: true as const, outcome: r.outcome }
              : { ok: false as const, error: r.error };
          }),
          branch: whileInCrew(async (branch: string) => {
            const r = await desktop.branchProject(
              crewIdNow,
              jobChannelId,
              branch,
            );
            return r.ok
              ? {
                  ok: true as const,
                  branch: r.branch,
                  created: r.created,
                }
              : { ok: false as const, error: r.error };
          }),
        }
      : {}),
  };
}
