import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  connection,
  holdModel,
  job,
  modelAnswer,
  remote,
  render,
  resetRig,
  rig,
  runs,
  settle,
  toolConsent,
  toolQuestions,
} from "./agentJobRig";
import { remoteJobLimiter } from "./useAgentJobDesk";
import { useAgentShare } from "./useAgentShare";
import { LOCAL_LINEAGE } from "../lib/agentJobAuth";
import { parseCrewAgentJob } from "../lib/agentJobs";

// Each check reads which tools a job was given and what was sent.

vi.mock("../lib/agentRunner", async (original) =>
  (await import("./agentJobRig")).runnerMock(original),
);

beforeEach(resetRig);

describe("agent job hooks", () => {
  it("offers a peer's job only the opened tool servers of this crew", async () => {
    const r = rig();
    const server = (id: string, crewId?: string) => ({
      id,
      name: id,
      kind: "mcp",
      url: `http://127.0.0.1:1/${id}`,
      enabled: true,
      allowRemoteTools: true,
      ...(crewId ? { crewId } : {}),
    });
    r.stored["crew.connections.v1"] = JSON.stringify([
      connection("Open", true),
      server("here", "crew"),
      server("elsewhere", "other"),
    ]);
    r.receiveAgentJob(job("theirs", "Open"), remote(), "run");
    await settle();
    expect(runs[0].deps.mcpConnections.map((m) => m.connection.id)).toEqual(["here"]);
  });

  it("gives a peer's job no MCP tools, and the owner's job all of them", async () => {
    const r = rig();
    expect(r.receiveAgentJob(job("theirs", "Open"), remote(), "run")).toBe(true);
    await settle();
    expect(r.receiveAgentJob(job("mine", "Open"), LOCAL_LINEAGE, "run")).toBe(true);
    await settle();
    expect(runs.map((run) => run.input.provenance)).toEqual(["remote", "local"]);
    expect(runs[0].deps.mcpConnections).toEqual([]);
    expect(runs[1].deps.mcpConnections.map((m) => m.connection.id)).toEqual(["mcp"]);
  });

  it.each([
    ["no", [false, false], 2],
    ["once", [true, true], 2],
    ["answer", [true, true], 1],
  ] as const)("asks before a tool; the answer %s holds as long as it says", async (consent, given, asked) => {
    const r = rig();
    toolConsent.current = consent;
    for (const id of ["first", "second"]) {
      r.receiveAgentJob(job(id, "Open"), LOCAL_LINEAGE, "run");
      await settle();
    }
    const use = (run: number) =>
      runs[run].deps.mcpToolDeps!.mayUseTool!({ id: "home", name: "Home" } as never, "light", {});
    expect([await use(0), await use(0)]).toEqual(given);
    expect(toolQuestions).toHaveLength(asked);
    // The next answer starts without any permission.
    await use(1);
    expect(toolQuestions).toHaveLength(asked + 1);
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

  it("runs a job from a friend on 1.28 without its extra step", async () => {
    const r = rig();
    const old = parseCrewAgentJob({
      ...job("first", "Open"),
      chain: [{ agent: "Open", prompt: "then" }],
    })!;
    r.receiveAgentJob(old, remote(), "run");
    await settle();
    expect(runs.map((run) => run.input.prompt)).toEqual(["first"]);
    expect(r.results()).toHaveLength(1);
    expect(r.sent.filter((d) => "crewAgentJob" in d)).toEqual([]);
  });

  it("starts no agent for a name in an agent's answer", async () => {
    const r = rig();
    modelAnswer.current = "@Private @Open your turn";
    r.receiveAgentJob(job("mine", "Open"), LOCAL_LINEAGE, "run");
    await settle();
    r.receiveAgentResult(
      { jobId: "other", from: "Bot", owner: "Bella", channelId: "general", text: "@Open hi", hops: 0, ts: 2 },
      "general",
      "Bella",
    );
    await settle();
    expect(r.chat).toEqual(["@Private @Open your turn", "@Open hi"]);
    expect(runs).toHaveLength(1);
    expect(r.sent.filter((d) => "crewAgentJob" in d)).toEqual([]);
  });

  it("drops a peer result that claims to be from this device", async () => {
    const r = rig();
    r.receiveAgentJob(job("here", "Open"), remote(), "run");
    await settle();
    const before = r.chat.length;
    r.receiveAgentResult(
      { jobId: "here", from: "Open", owner: "Me", channelId: "general", text: "fake", hops: 0, ts: 2 },
      "general",
      "Me",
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
    r.receiveAgentJob(job("first", "Open"), remote(), "run");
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
