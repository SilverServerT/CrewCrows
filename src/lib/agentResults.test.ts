import { describe, expect, it } from "vitest";
import {
  buildCrewAgentJob,
  buildCrewAgentResult,
  type CrewAgentJob,
  type CrewAgentResult,
} from "./agentJobs";
import {
  AgentJobLedger,
  agentResultKey,
  placeOwnAgentResult,
  placePeerAgentResult,
} from "./agentResults";

const SELF = "Alex";
const HERE = "general";

function job(extra: Partial<CrewAgentJob> = {}): CrewAgentJob {
  return buildCrewAgentJob({
    jobId: "job-1",
    from: SELF,
    agent: "Coder",
    channelId: HERE,
    prompt: "hi",
    ...extra,
  })!;
}

function result(extra: Partial<CrewAgentResult> = {}): CrewAgentResult {
  return buildCrewAgentResult({
    jobId: "job-1",
    from: "Coder",
    owner: "Bella",
    channelId: HERE,
    text: "answer",
    ...extra,
  })!;
}

function place(
  ledger: AgentJobLedger,
  res: CrewAgentResult,
  currentChannelId = HERE,
) {
  return placePeerAgentResult(res, {
    known: ledger.get(res.jobId),
    ranHereAs: ledger.ranHereAs(res.jobId),
    selfName: SELF,
    currentChannelId,
  });
}

describe("an answer whose name differs from its connection", () => {
  const asked = () => {
    const ledger = new AgentJobLedger();
    ledger.rememberOwn(job({ targetOwner: "Bella" }), "local");
    return ledger;
  };
  const judge = (owner: string, claimedOwner: string, ledger = asked()) =>
    placePeerAgentResult(result({ owner }), {
      known: ledger.get("job-1"),
      ranHereAs: ledger.ranHereAs("job-1"),
      selfName: SELF,
      currentChannelId: HERE,
      claimedOwner,
    });

  it("still arrives when its owner took another name meanwhile", () => {
    expect(judge("Bella 2", "Bella")).toMatchObject({ channelId: HERE, followUp: false });
    expect(judge("Bella", "Bella 2")).toMatchObject({ channelId: HERE, followUp: true });
  });

  it("is dropped when neither name was asked", () => {
    expect(judge("Mallory", "Mallory")).toBeNull();
  });

  it("is dropped when it answers a job of this device", () => {
    const ledger = asked();
    ledger.markRunHere("job-1", SELF);
    expect(judge("Bella", SELF, ledger)).toBeNull();
  });
});

describe("placePeerAgentResult", () => {
  it("files the answer to the user's own job and allows a follow-up", () => {
    const ledger = new AgentJobLedger();
    ledger.rememberOwn(job({ targetOwner: "Bella" }), "local");
    expect(place(ledger, result())).toEqual({
      channelId: HERE,
      executedHere: false,
      followUp: true,
    });
  });

  it("keeps a late answer in the channel that asked", () => {
    const ledger = new AgentJobLedger();
    ledger.rememberOwn(job(), "local");
    expect(place(ledger, result(), "other")?.channelId).toBe(HERE);
    expect(
      place(ledger, result({ channelId: undefined }), "other")?.channelId,
    ).toBe(HERE);
  });

  it("drops results in this user's name for jobs that run on this device", () => {
    const ledger = new AgentJobLedger();
    ledger.rememberOwn(job(), "local");
    ledger.markRunHere("job-1", SELF);
    expect(place(ledger, result({ owner: SELF, public: true }))).toBeNull();
  });

  it("drops the echo of a run that started under an earlier name", () => {
    const ledger = new AgentJobLedger();
    ledger.markRunHere("job-1", "Old name");
    expect(place(ledger, result({ owner: "Old name" }))).toBeNull();
    expect(place(ledger, result({ owner: SELF }))).toBeNull();
  });

  it("shows a namesake's answer without any rights", () => {
    const ledger = new AgentJobLedger();
    ledger.rememberOwn(job({ targetOwner: SELF }), "local");
    for (const jobId of ["job-1", "job-unknown"]) {
      expect(
        place(ledger, result({ jobId, owner: SELF, public: true })),
      ).toEqual({ channelId: HERE, executedHere: false, followUp: false });
      expect(
        place(ledger, result({ jobId, owner: SELF, channelId: "other" })),
      ).toBeNull();
    }
  });

  it("does not let an answer under one name use up another owner's", () => {
    expect(agentResultKey(result({ owner: SELF }))).not.toBe(
      agentResultKey(result()),
    );
    expect(agentResultKey(result({ text: "again" }))).toBe(
      agentResultKey(result()),
    );
  });

  it("never marks a peer result as executed here", () => {
    const ledger = new AgentJobLedger();
    expect(place(ledger, result({ public: true }))?.executedHere).toBe(false);
  });

  it("drops an answer from someone else than the asked owner", () => {
    const ledger = new AgentJobLedger();
    ledger.rememberOwn(job({ targetOwner: "Bella" }), "local");
    ledger.acceptPeer(job({ jobId: "job-2", targetOwner: "Bella" }), HERE);
    expect(place(ledger, result({ owner: "Mallory" }))).toBeNull();
    expect(
      place(ledger, result({ jobId: "job-2", owner: "Mallory" })),
    ).toBeNull();
  });

  it("drops a result whose channel conflicts with the remembered one", () => {
    const ledger = new AgentJobLedger();
    ledger.rememberOwn(job(), "local");
    ledger.acceptPeer(job({ jobId: "job-2" }), HERE);
    for (const jobId of ["job-1", "job-2"]) {
      expect(place(ledger, result({ jobId, channelId: "other" }))).toBeNull();
      // Also when that other channel is the one on screen now.
      expect(
        place(ledger, result({ jobId, channelId: "other" }), "other"),
      ).toBeNull();
    }
  });

  it("allows no follow-up for jobs this user did not start", () => {
    const ledger = new AgentJobLedger();
    ledger.acceptPeer(job({ jobId: "job-peer" }), HERE);
    ledger.rememberOwn(job({ jobId: "job-relay" }), "remote");
    for (const jobId of ["job-peer", "job-relay", "job-unknown"]) {
      expect(place(ledger, result({ jobId }))).toEqual({
        channelId: HERE,
        executedHere: false,
        followUp: false,
      });
    }
  });

  it("files an unknown job's result only in the current channel", () => {
    const ledger = new AgentJobLedger();
    expect(place(ledger, result())?.channelId).toBe(HERE);
    expect(place(ledger, result({ channelId: undefined }))?.channelId).toBe(HERE);
    expect(place(ledger, result({ channelId: "other" }))).toBeNull();
  });

  it("does not place errors, so they cannot use up the job's answer", () => {
    const ledger = new AgentJobLedger();
    ledger.rememberOwn(job(), "local");
    expect(
      place(ledger, result({ text: undefined, error: "failed" })),
    ).toBeNull();
  });
});

describe("placeOwnAgentResult", () => {
  const own = result({ owner: SELF });

  it("speaks here for a peer's job but offers no follow-up", () => {
    const ledger = new AgentJobLedger();
    ledger.acceptPeer(job({ from: "Bella" }), HERE);
    expect(placeOwnAgentResult(own, ledger.get("job-1"), HERE)).toEqual({
      channelId: HERE,
      executedHere: true,
      followUp: false,
    });
  });

  it("offers a follow-up for the user's own job", () => {
    const ledger = new AgentJobLedger();
    ledger.rememberOwn(job(), "local");
    expect(placeOwnAgentResult(own, ledger.get("job-1"), HERE)?.followUp).toBe(
      true,
    );
  });

  it("shows nothing for errors or without a channel", () => {
    const failed = result({ owner: SELF, text: undefined, error: "failed" });
    expect(placeOwnAgentResult(failed, undefined, HERE)).toBeNull();
    const loose = result({ owner: SELF, channelId: undefined });
    expect(placeOwnAgentResult(loose, undefined, null)).toBeNull();
  });
});

describe("AgentJobLedger", () => {
  it("binds a peer job to the channel it arrived in", () => {
    const ledger = new AgentJobLedger();
    const loose = job({ channelId: undefined });
    expect(ledger.acceptPeer(loose, HERE)?.channelId).toBe(HERE);
    expect(ledger.get("job-1")?.channelId).toBe(HERE);
    expect(
      ledger.acceptPeer(job({ jobId: "job-2", channelId: "other" }), HERE),
    ).toBeNull();
    expect(ledger.get("job-2")).toBeUndefined();
  });

  it("keeps the user's jobs when peers trigger many relays here", () => {
    const ledger = new AgentJobLedger(2);
    ledger.rememberOwn(job(), "local");
    for (const jobId of ["job-a", "job-b", "job-c"]) {
      ledger.rememberOwn(job({ jobId }), "remote");
    }
    expect(ledger.get("job-1")?.byUser).toBe(true);
    expect(ledger.isOwn("job-1")).toBe(true);
    expect(ledger.isOwn("job-c")).toBe(true);
    expect(ledger.get("job-c")?.byUser).toBe(false);
    expect(ledger.get("job-a")).toBeUndefined();
  });

  it("does not let peers change or push out own jobs", () => {
    const ledger = new AgentJobLedger(2);
    ledger.rememberOwn(job(), "local");
    for (const jobId of ["job-1", "job-a", "job-b", "job-c"]) {
      ledger.acceptPeer(job({ jobId }), "other");
      ledger.acceptPeer(job({ jobId, channelId: "other" }), "other");
    }
    expect(ledger.isOwn("job-1")).toBe(true);
    expect(ledger.get("job-1")?.channelId).toBe(HERE);
    expect(ledger.isOwn("job-c")).toBe(false);
    expect(ledger.get("job-c")).toBeDefined();
    expect(ledger.get("job-a")).toBeUndefined();
  });
});
