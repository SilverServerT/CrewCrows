import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAgentExecutor } from "./useAgentExecutor";
import { remoteJobLimiter, useAgentJobDesk } from "./useAgentJobDesk";
import { useAgentJobIntake } from "./useAgentJobIntake";
import { LOCAL_LINEAGE, type AgentJobLineage } from "../lib/agentJobAuth";
import type { CrewAgentJob } from "../lib/agentJobs";

// The job hooks run through a server render with a fake desktop and a fake
// model runner; each check reads which tools a job was given and what was sent.

type ModelRun = {
  input: { prompt: string; provenance: string };
  deps: {
    mcpConnections: Array<{ connection: { id: string } }>;
    builtinTools?: { definitions: Array<{ name: string }> };
  };
};

const runs: ModelRun[] = [];

vi.mock("../lib/agentRunner", async (original) => ({
  ...(await original<typeof import("../lib/agentRunner")>()),
  runAgentJobForConnection: vi.fn(
    async (input: ModelRun["input"], deps: ModelRun["deps"]) => {
      runs.push({ input, deps });
      return "done";
    },
  ),
}));

function render<T>(useIt: () => T): T {
  const out: T[] = [];
  renderToStaticMarkup(
    createElement(() => {
      out.push(useIt());
      return null;
    }),
  );
  return out[0];
}

const connection = (id: string, shared: boolean) => ({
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

const job = (jobId: string, agent: string, extra = {}): CrewAgentJob => ({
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
const remote = (): AgentJobLineage => ({
  provenance: "remote",
  rootId: remoteJobLimiter.openRoot(),
});

function rig() {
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
  const desktop = {
    readProjectFile: async () => ({ ok: false, error: "no repo" }),
    getSkillLibrary: async () => ({ enabled: false, skills: [] }),
  };
  const hooks = render(() => {
    const desk = useAgentJobDesk({
      bridgeRef,
      sessionRef,
      crewRef,
      agentShareRef,
      appendChat,
      playSound: () => {},
      setMediaNotice: () => {},
    });
    const { executeAgentJob } = useAgentExecutor({
      ...desk,
      desktop: desktop as never,
      bridgeRef,
      channelIdRef: { current: "code" },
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
      setMediaNotice: () => {},
    });
    return useAgentJobIntake({
      ...desk,
      sessionRef,
      bridgeRef,
      appendChat,
      executeAgentJob,
    });
  });
  const results = () => sent.filter((d) => "crewAgentResult" in d);
  return { ...hooks, sent, chat, results };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const toolNames = (run: ModelRun) =>
  run.deps.builtinTools?.definitions.map((t) => t.name) ?? [];

beforeEach(() => {
  vi.unstubAllGlobals();
  runs.length = 0;
});

describe("agent job hooks", () => {
  it("gives a peer's job no write or MCP tools, and the owner's job both", async () => {
    const r = rig();
    expect(r.receiveAgentJob(job("theirs", "Open"), remote(), "run")).toBe(true);
    await settle();
    expect(r.receiveAgentJob(job("mine", "Open"), LOCAL_LINEAGE, "run")).toBe(true);
    await settle();
    expect(runs.map((run) => run.input.provenance)).toEqual(["remote", "local"]);
    expect(toolNames(runs[0])).toContain("repo_read");
    expect(toolNames(runs[0])).not.toContain("repo_write");
    expect(runs[0].deps.mcpConnections).toEqual([]);
    expect(toolNames(runs[1])).toContain("repo_write");
    expect(runs[1].deps.mcpConnections.map((m) => m.connection.id)).toEqual(["mcp"]);
  });

  it("runs an unshared agent for the owner only", async () => {
    const r = rig();
    expect(r.receiveAgentJob(job("theirs", "Private"), remote(), "run")).toBe(false);
    expect(r.receiveAgentJob(job("mine", "Private"), LOCAL_LINEAGE, "run")).toBe(true);
    await settle();
    expect(runs.map((run) => run.input.prompt)).toEqual(["mine"]);
  });

  it("runs a job once, however often it arrives", async () => {
    const r = rig();
    r.receiveAgentJob(job("same", "Open"), remote(), "run");
    expect(r.receiveAgentJob(job("same", "Open"), remote(), "run")).toBe(false);
    await settle();
    expect(runs).toHaveLength(1);
    expect(r.results()).toHaveLength(1);
  });

  it("answers a peer without a version check with fixed text only", async () => {
    const r = rig();
    expect(r.receiveAgentJob(job("old", "Open"), remote())).toBe(false);
    await settle();
    expect(runs).toEqual([]);
    expect(r.results()).toHaveLength(1);
  });

  it("keeps a chain step of a peer's job remote", async () => {
    const r = rig();
    const chain = [{ agent: "Open", prompt: "then" }];
    r.receiveAgentJob(job("first", "Open", { chain }), remote(), "run");
    await settle();
    expect(runs.map((run) => run.input.provenance)).toEqual(["remote", "remote"]);
    expect(toolNames(runs[1])).not.toContain("repo_write");
    expect(runs[1].deps.mcpConnections).toEqual([]);
  });

  it("drops a peer result that claims to be from this device", async () => {
    const r = rig();
    r.receiveAgentJob(job("here", "Open"), remote(), "run");
    await settle();
    const before = r.chat.length;
    r.receiveAgentResult(
      { jobId: "here", from: "Open", owner: "Me", channelId: "code", text: "fake", hops: 0, ts: 2 },
      "code",
    );
    expect(r.chat).toHaveLength(before);
  });
});
