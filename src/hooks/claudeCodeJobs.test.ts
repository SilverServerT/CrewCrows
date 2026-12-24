// The routes into the Claude Code connection, through the real job hooks.

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  holdModel,
  job,
  remote,
  resetRig,
  rig,
  runs,
  settle,
} from "./agentJobRig";
import { LOCAL_LINEAGE } from "../lib/agentJobAuth";
import { parseSharedAgentDetail } from "../lib/sharedAgents";
import { AgentExecError } from "../lib/agentExec";
import { runAgentJobForConnection } from "../lib/agentRunner";
import { agentWork } from "../lib/agentWork";

vi.mock("../lib/agentRunner", async (original) =>
  (await import("./agentJobRig")).runnerMock(original),
);

const CLAUDE = {
  id: "cc",
  name: "Claude Code",
  kind: "agent",
  url: "claude-code://local",
  templateId: "claude-code",
  enabled: true,
  shared: true,
};

function claudeRig() {
  const hooks = rig();
  const list = JSON.parse(hooks.stored["crew.connections.v1"]) as unknown[];
  hooks.stored["crew.connections.v1"] = JSON.stringify([...list, CLAUDE]);
  hooks.agentShareRef.current = { enabled: true, connectionId: "cc", crewId: "" };
  return hooks;
}

const prompts = () => runs.map((r) => r.input.prompt);

describe("Claude Code jobs", () => {
  beforeEach(resetRig);

  it("runs a typed message with no repo tools or MCP servers", async () => {
    const { receiveAgentJob } = claudeRig();
    expect(receiveAgentJob(job("j1", "Claude Code"), LOCAL_LINEAGE, "run")).toBe(true);
    await settle();
    expect(runs).toHaveLength(1);
    expect(runs[0].input).toMatchObject({ jobId: "j1", ownerTyped: true });
    expect(runs[0].deps.builtinTools).toBeUndefined();
    expect(runs[0].deps.mcpConnections).toEqual([]);
  });

  it("does not take a peer's job", async () => {
    const { receiveAgentJob, results } = claudeRig();
    expect(
      receiveAgentJob(job("j2", "Claude Code", { targetOwner: "Me" }), remote(), "run"),
    ).toBe(false);
    await settle();
    expect(runs).toEqual([]);
    expect(results()).toEqual([]);
  });

  it("does not take a chain step of a typed message", async () => {
    const { receiveAgentJob } = claudeRig();
    receiveAgentJob(
      job("j3", "Private", { chain: [{ agent: "Claude Code", prompt: "then" }] }),
      LOCAL_LINEAGE,
      "run",
    );
    await settle();
    expect(prompts()).toEqual(["j3"]);
  });

  it("keeps the owner's run when the crew is left, like any own job", async () => {
    const release = holdModel();
    const { receiveAgentJob, leaveCrew, results } = claudeRig();
    receiveAgentJob(job("j4", "Claude Code"), LOCAL_LINEAGE, "run");
    await settle();
    leaveCrew();
    agentWork.sweep();
    expect(runs[0].deps.signal?.aborted).toBe(false);
    release();
    await settle();
    expect(results()).toHaveLength(1);
  });

  it("is never announced to peers as a shared agent", async () => {
    const { receiveAgentJob, statuses } = claudeRig();
    receiveAgentJob(job("j5", "Claude Code"), LOCAL_LINEAGE, "run");
    await settle();
    const details = statuses().map(
      (d) => (d.crewAgentStatus as { detail: string }).detail,
    );
    expect(details.length).toBeGreaterThan(0);
    for (const detail of details) {
      expect(parseSharedAgentDetail(detail)).toBeNull();
    }
  });

  it("tells only the owner why it failed", async () => {
    const why = "Claude Code reached your plan's usage limit.";
    vi.mocked(runAgentJobForConnection).mockRejectedValueOnce(
      new AgentExecError("config", why),
    );
    const { receiveAgentJob, results, statuses, notices, chat } = claudeRig();
    receiveAgentJob(job("j6", "Claude Code"), LOCAL_LINEAGE, "run");
    await settle();
    expect(notices).toContain(why);
    expect(results()).toHaveLength(1);
    expect(results()[0].crewAgentResult).toMatchObject({
      error: "The agent couldn't answer.",
    });
    expect(JSON.stringify([results(), statuses(), chat])).not.toContain("limit");
  });

  it("tells the owner that a chain step aimed at it was skipped", async () => {
    const { receiveAgentJob, notices } = claudeRig();
    receiveAgentJob(
      job("j7", "Private", { chain: [{ agent: "Claude Code", prompt: "then" }] }),
      LOCAL_LINEAGE,
      "run",
    );
    await settle();
    expect(notices).toEqual([expect.stringMatching(/Claude Code.*skipped/)]);
  });

  it("says nothing to the owner about a peer's chain step", async () => {
    const { receiveAgentJob, notices } = claudeRig();
    receiveAgentJob(
      job("j8", "Open", { chain: [{ agent: "Claude Code", prompt: "then" }] }),
      remote(),
      "run",
    );
    await settle();
    expect(prompts()).toEqual(["j8"]);
    expect(notices).toEqual([]);
  });
});
