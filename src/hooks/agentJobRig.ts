// Runs the job hooks through a server render with a fake desktop and a fake
// model runner. A test file mocks "../lib/agentRunner" with `runnerMock`.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import { useAgentResultOutbox } from "./useAgentResultOutbox";
import type { ToolConsent } from "../lib/toolQuestion";
import { useAgentExecutor } from "./useAgentExecutor";
import { remoteJobLimiter, useAgentJobDesk } from "./useAgentJobDesk";
import { useAgentJobIntake } from "./useAgentJobIntake";
import type { AgentJobLineage } from "../lib/agentJobAuth";
import type { CrewAgentJob } from "../lib/agentJobs";
import type { AgentToolDeps } from "../lib/agentTools";
import { agentWork } from "../lib/agentWork";

export type ModelRun = {
  input: { prompt: string; provenance: string };
  deps: {
    signal?: AbortSignal;
    mcpConnections: Array<{ connection: { id: string } }>;
    mcpToolDeps?: Pick<AgentToolDeps, "mayUseTool">;
    builtinTools?: { definitions: Array<{ name: string }> };
  };
};

export const runs: ModelRun[] = [];
/** What the owner was asked, and what the owner answers. */
export const toolQuestions: string[] = [];
export const toolConsent: { current: ToolConsent } = { current: "no" };
/** While set, model runs wait for it. */
let held: Promise<void> | null = null;

export function holdModel(): () => void {
  let release = () => {};
  held = new Promise((resolve) => (release = resolve));
  return () => {
    held = null;
    release();
  };
}

export async function runnerMock(
  original: () => Promise<unknown>,
) {
  return {
    ...((await original()) as typeof import("../lib/agentRunner")),
    runAgentJobForConnection: vi.fn(
      async (input: ModelRun["input"], deps: ModelRun["deps"]) => {
        runs.push({ input, deps });
        await held;
        return "done";
      },
    ),
  };
}

/** Forget everything the last test left behind. */
export function resetRig(): void {
  vi.unstubAllGlobals();
  agentWork.endNow();
  agentWork.openAgain();
  runs.length = 0;
  toolQuestions.length = 0;
  toolConsent.current = "no";
  held = null;
}

export function render<T>(useIt: () => T): T {
  const out: T[] = [];
  renderToStaticMarkup(
    createElement(() => {
      out.push(useIt());
      return null;
    }),
  );
  return out[0];
}

export const connection = (id: string, shared: boolean) => ({
  id,
  name: id,
  agentName: id,
  kind: "llm",
  url: "http://127.0.0.1:1/",
  templateId: "ollama",
  model: "m",
  enabled: true,
  shared,
});

export const job = (jobId: string, agent: string, extra = {}): CrewAgentJob => ({
  jobId,
  from: "Me",
  origin: "Me",
  agent,
  channelId: "code",
  prompt: jobId,
  hops: 0,
  ts: 1,
  ...extra,
});

/** As a peer's request gets it on arrival. */
export const remote = (): AgentJobLineage => ({
  provenance: "remote",
  rootId: remoteJobLimiter.openRoot(),
});

export function rig() {
  const stored: Record<string, string> = {
    "crew.connections.v1": JSON.stringify([
      connection("Open", true),
      connection("Private", false),
      {
        id: "mcp",
        name: "tools",
        kind: "mcp",
        url: "http://127.0.0.1:1/mcp",
        enabled: true,
      },
    ]),
  };
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored[key] ?? null,
    setItem: (key: string, value: string) => {
      stored[key] = value;
    },
    removeItem: () => {},
  });
  const sent: Array<Record<string, unknown>> = [];
  const chat: string[] = [];
  const notices: unknown[] = [];
  const setMediaNotice = (notice: unknown) => {
    notices.push(notice);
  };
  const bridgeRef = {
    current: {
      send: (message: { sendData: Record<string, unknown> }) =>
        sent.push(message.sendData),
    } as never,
  };
  const sessionRef = { current: { displayName: "Me" } as never };
  const channels = [{ id: "code", name: "Code", mode: "code" as const }];
  const crewRef = {
    current: { id: "crew", name: "Crew", channels } as never,
  };
  const agentShareRef = { current: { enabled: false, connectionId: "", crewId: "" } };
  const appendChat = (entry: { text: string }) => {
    chat.push(entry.text);
  };
  // A test may replace these, to hold one of them.
  const desktop = {
    readProjectFile: async () => ({ ok: false, error: "no repo" }),
    getSkillLibrary: async () => ({ enabled: false, skills: [] }),
  };
  const channelIdRef: { current: string | null } = { current: "code" };
  let inCrewRef = { current: true };
  const hooks = render(() => {
    const desk = useAgentJobDesk({
      bridgeRef,
      sessionRef,
      crewRef,
      agentShareRef,
      appendChat,
      playSound: () => {},
      setMediaNotice,
    });
    inCrewRef = desk.inCrewRef;
    const shareResult = useAgentResultOutbox(bridgeRef, []);
    const { executeAgentJob } = useAgentExecutor({
      ...desk,
      desktop: desktop as never,
      bridgeRef,
      shareResult,
      channelIdRef,
      crewRef,
      customChannelsRef: { current: [] },
      sessionRef,
      buildRoomAccessRef: {
        current: {
          "crew:code": { read: true, write: true, allowRemoteWrite: false },
        },
      },
      agentShareRef,
      appendChat,
      setMediaNotice,
      askTool: async (question) => {
        toolQuestions.push(question.tool);
        return toolConsent.current;
      },
    });
    return useAgentJobIntake({
      ...desk,
      sessionRef,
      shareResult,
      appendChat,
      executeAgentJob,
    });
  });
  const results = () => sent.filter((d) => "crewAgentResult" in d);
  const statuses = () => sent.filter((d) => "crewAgentStatus" in d);
  /** What unmounting the shell does: a crew switch or leaving the server. */
  const leaveCrew = () => {
    inCrewRef.current = false;
  };
  return {
    ...hooks,
    desktop,
    sent,
    chat,
    notices,
    results,
    statuses,
    channelIdRef,
    agentShareRef,
    stored,
    leaveCrew,
  };
}

export const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
export const toolNames = (run: ModelRun) =>
  run.deps.builtinTools?.definitions.map((t) => t.name) ?? [];
