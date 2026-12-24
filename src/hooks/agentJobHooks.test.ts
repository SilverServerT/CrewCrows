import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAgentExecutor } from "./useAgentExecutor";
import { remoteJobLimiter, useAgentJobDesk } from "./useAgentJobDesk";
import { useAgentJobIntake } from "./useAgentJobIntake";
import { useAgentShare } from "./useAgentShare";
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
/** While set, model runs wait for it. */
let held: Promise<void> | null = null;

function holdModel(): () => void {
  let release = () => {};
  held = new Promise((resolve) => (release = resolve));
  return () => {
    held = null;
    release();
  };
}

vi.mock("../lib/agentRunner", async (original) => ({
  ...(await original<typeof import("../lib/agentRunner")>()),
  runAgentJobForConnection: vi.fn(
    async (input: ModelRun["input"], deps: ModelRun["deps"]) => {
      runs.push({ input, deps });
      await held;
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
      setMediaNotice: () => {},
    });
    inCrewRef = desk.inCrewRef;
    const { executeAgentJob } = useAgentExecutor({
      ...desk,
      desktop: desktop as never,
      bridgeRef,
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
  const statuses = () => sent.filter((d) => "crewAgentStatus" in d);
  /** What unmounting the shell does: a crew switch or leaving the server. */
  const leaveCrew = () => {
    inCrewRef.current = false;
  };
  return {
    ...hooks,
    sent,
    chat,
    results,
    statuses,
    channelIdRef,
    agentShareRef,
    stored,
    leaveCrew,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const toolNames = (run: ModelRun) =>
  run.deps.builtinTools?.definitions.map((t) => t.name) ?? [];

beforeEach(() => {
  vi.unstubAllGlobals();
  runs.length = 0;
  held = null;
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

  it.each([
    ["switched channel", "other"],
    ["left the channel", null],
  ])("still runs a peer's waiting job after the owner %s", async (_name, channel) => {
    const r = rig();
    const release = holdModel();
    r.receiveAgentJob(job("running", "Open"), remote(), "run");
    r.receiveAgentJob(job("waiting", "Open"), remote(), "run");
    await settle();
    r.channelIdRef.current = channel;
    release();
    await settle();
    expect(runs.map((run) => run.input.prompt)).toEqual(["running", "waiting"]);
    expect(r.results()).toHaveLength(2);
  });

  it("drops a peer's waiting job once the owner left the crew", async () => {
    const dropped = vi.spyOn(remoteJobLimiter, "dropped");
    const started = vi.spyOn(remoteJobLimiter, "started");
    const r = rig();
    const release = holdModel();
    r.receiveAgentJob(job("mine", "Open"), LOCAL_LINEAGE, "run");
    r.receiveAgentJob(job("theirs", "Open"), remote(), "run");
    r.receiveAgentJob(job("mine-too", "Open"), LOCAL_LINEAGE, "run");
    await settle();
    r.leaveCrew();
    release();
    await settle();
    // The owner's own jobs carry on.
    expect(runs.map((run) => run.input.prompt)).toEqual(["mine", "mine-too"]);
    expect(r.results()).toHaveLength(2);
    expect(r.statuses()).toHaveLength(4);
    expect(dropped).toHaveBeenCalledTimes(1);
    expect(started).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("ignores a peer's job that arrives after the owner left the crew", async () => {
    // As after the wait for the sender's version.
    const r = rig();
    r.leaveCrew();
    expect(r.receiveAgentJob(job("late", "Open"), remote(), "run")).toBe(false);
    expect(r.receiveAgentJob(job("old", "Open"), remote())).toBe(false);
    await settle();
    expect(runs).toEqual([]);
    expect(r.sent).toEqual([]);
  });

  it("sends nothing for a peer's job still running when the owner left the crew", async () => {
    const r = rig();
    const release = holdModel();
    const chain = [{ agent: "Open", prompt: "then" }];
    r.receiveAgentJob(job("first", "Open", { chain }), remote(), "run");
    await settle();
    const before = r.sent.length;
    r.leaveCrew();
    release();
    await settle();
    expect(runs).toHaveLength(1);
    expect(r.sent).toHaveLength(before);
    expect(r.chat).toEqual([]);
  });

  it("does not run a waiting job whose agent was unshared meanwhile", async () => {
    const r = rig();
    const release = holdModel();
    r.receiveAgentJob(job("running", "Open"), remote(), "run");
    r.receiveAgentJob(job("waiting", "Open"), remote(), "run");
    await settle();
    r.stored["crew.connections.v1"] = JSON.stringify([connection("Open", false)]);
    release();
    await settle();
    expect(runs).toHaveLength(1);
  });
});

describe("the Agent share setting", () => {
  it.each([
    ["its own crew", "here", "Open"],
    ["another crew", "there", null],
  ])("is listed in %s only when chosen", (_name, crewId, label) => {
    const r = rig();
    r.stored["crew.agentshare.v1"] = JSON.stringify({
      enabled: true,
      connectionId: "Open",
      crewId: "here",
    });
    const share = render(() => useAgentShare(crewId));
    expect(share.ownSharedLabel).toBe(label);
    // Settings still sees and edits it everywhere.
    expect(share.agentShare.connectionId).toBe("Open");
  });
});
