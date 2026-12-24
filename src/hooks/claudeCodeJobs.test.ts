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

  it("ends the run when the owner leaves the crew", async () => {
    const release = holdModel();
    const { receiveAgentJob, leaveCrew, results } = claudeRig();
    receiveAgentJob(job("j4", "Claude Code"), LOCAL_LINEAGE, "run");
    await settle();
    leaveCrew();
    agentWork.sweep();
    expect(runs[0].deps.signal?.aborted).toBe(true);
    release();
    await settle();
    expect(results()).toEqual([]);
  });
});
