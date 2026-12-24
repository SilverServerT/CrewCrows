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
import { remoteJobLimiter } from "./useAgentJobDesk";
import { LOCAL_LINEAGE } from "../lib/agentJobAuth";
import { agentWork } from "../lib/agentWork";

// Ending work and closing the agents, through the real hooks.

vi.mock("../lib/agentRunner", async (original) =>
  (await import("./agentJobRig")).runnerMock(original),
);

const ENDED = "Ended by the owner before it finished.";
const CLOSED = "Not taking questions right now.";

const texts = (results: Array<Record<string, unknown>>) =>
  results.map((d) => (d.crewAgentResult as { text: string }).text);

/** Notices are throttled per app run: give every test its own connection. */
let uuid = 0;
let clock = 0;

beforeEach(() => {
  resetRig();
  vi.restoreAllMocks();
  uuid += 1;
  clock += 60_000;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});

describe("ending agent work", () => {
  it("End now tells the peer once, runs nothing more and frees each slot once", async () => {
    const dropped = vi.spyOn(remoteJobLimiter, "dropped");
    const started = vi.spyOn(remoteJobLimiter, "started");
    const r = rig();
    const release = holdModel();
    const chain = [{ agent: "Open", prompt: "then" }];
    r.receiveAgentJob(job("running", "Open", { chain }), remote(), "run", `p${uuid}`);
    r.receiveAgentJob(job("waiting", "Open"), remote(), "run", `p${uuid}`);
    r.receiveAgentJob(job("mine", "Open"), LOCAL_LINEAGE, "run");
    await settle();
    agentWork.endNow();
    await settle();
    // The queue moved on while the model still had not answered.
    expect(agentWork.snapshot().running).toBeNull();
    expect(runs[0].deps.signal?.aborted).toBe(true);
    release();
    await settle();
    expect(runs.map((run) => run.input.prompt)).toEqual(["running"]);
    expect(texts(r.results())).toEqual([ENDED]);
    expect(r.chat).toEqual([ENDED]);
    expect(r.sent.filter((d) => "crewAgentJob" in d)).toEqual([]);
    expect(dropped).toHaveBeenCalledTimes(1);
    expect(started).toHaveBeenCalledTimes(1);
  });

  it("sends no text for the owner's own ended question", async () => {
    const r = rig();
    holdModel();
    r.receiveAgentJob(job("mine", "Open"), LOCAL_LINEAGE, "run");
    await settle();
    agentWork.endNow();
    await settle();
    expect(r.results()).toEqual([]);
    expect(r.chat).toEqual([]);
  });

  it("refuses others while closed, with a fixed text, and runs the owner", async () => {
    const started = vi.spyOn(remoteJobLimiter, "started");
    const r = rig();
    agentWork.endNow();
    expect(
      r.receiveAgentJob(job("theirs", "Open"), remote(), "run", `p${uuid}`),
    ).toBe(false);
    expect(r.receiveAgentJob(job("mine", "Open"), LOCAL_LINEAGE, "run")).toBe(true);
    await settle();
    expect(runs.map((run) => run.input.prompt)).toEqual(["mine"]);
    expect(texts(r.results())).toEqual([CLOSED, "done"]);
    expect(started).not.toHaveBeenCalled();
    agentWork.openAgain();
    expect(
      r.receiveAgentJob(job("again", "Open"), remote(), "run", `p${uuid}`),
    ).toBe(true);
    await settle();
    expect(runs).toHaveLength(2);
  });

  it("says nothing about closed to a peer it would not answer anyway", async () => {
    const r = rig();
    agentWork.endNow();
    r.receiveAgentJob(job("private", "Private"), remote(), "run", `p${uuid}`);
    await settle();
    expect(r.sent).toEqual([]);
  });

  it("End after queue finishes what it holds, chain steps included", async () => {
    const r = rig();
    const release = holdModel();
    const chain = [{ agent: "Open", prompt: "then" }];
    r.receiveAgentJob(job("running", "Open", { chain }), remote(), "run", `p${uuid}`);
    r.receiveAgentJob(job("waiting", "Open"), remote(), "run", `p${uuid}`);
    await settle();
    agentWork.endAfterQueue();
    expect(
      r.receiveAgentJob(job("new", "Open"), remote(), "run", `p${uuid}`),
    ).toBe(false);
    release();
    await settle();
    expect(runs).toHaveLength(3);
    expect(texts(r.results())).toEqual([CLOSED, "done", "done", "done"]);
    expect(agentWork.snapshot()).toEqual({
      mode: "finishing",
      running: null,
      waiting: 0,
    });
  });

  it("keeps the closed state for the next shell", () => {
    rig();
    agentWork.endNow();
    const next = rig();
    expect(
      next.receiveAgentJob(job("theirs", "Open"), remote(), "run", `p${uuid}`),
    ).toBe(false);
  });
});
