import { describe, expect, it } from "vitest";
import {
  buildCrewAgentJob,
  type AgentShareSettings,
  type CrewAgentJob,
} from "./agentJobs";
import {
  acceptAgentJob,
  LOCAL_LINEAGE,
  resolveAgentJobConnection,
  type AgentJobLineage,
} from "./agentJobAuth";
import type { AgentVersionGate } from "./peerVersion";
import type { ConnectionEntry } from "./connections";

const OLLAMA: ConnectionEntry = {
  id: "conn-ollama",
  name: "Ollama12gb",
  kind: "llm",
  url: "http://localhost:11434/",
  templateId: "ollama",
  model: "qwen3.5:9b",
  enabled: true,
  agentHandle: "ollama",
};

const SHARE_OFF: AgentShareSettings = {
  enabled: false,
  connectionId: "",
  crewId: "",
};

function job(extra: Partial<Parameters<typeof buildCrewAgentJob>[0]> = {}): CrewAgentJob {
  const built = buildCrewAgentJob({
    jobId: "job-test0001",
    from: "Alex",
    origin: "Alex",
    agent: "Ollama12gb",
    targetOwner: "Alex",
    prompt: "do something",
    ...extra,
  });
  if (!built) throw new Error("fixture job invalid");
  return built;
}

describe("resolveAgentJobConnection (spoofing guard)", () => {
  it("rejects a remote forged from/origin equal to the owner for unshared connections", () => {
    const forged = job({ from: "Alex", origin: "Alex", targetOwner: "Alex" });
    // Payload claims to be Alex, but provenance is remote (from onAgentJob).
    expect(
      resolveAgentJobConnection(forged, {
        local: false,
        selfName: "Alex",
        crewId: "builtin",
        agentShare: SHARE_OFF,
        connections: [OLLAMA],
      }),
    ).toBeUndefined();
  });

  it("allows the same job when local provenance is true (own send path)", () => {
    const own = job({ from: "Alex", origin: "Alex", targetOwner: "Alex" });
    expect(
      resolveAgentJobConnection(own, {
        local: true,
        selfName: "Alex",
        crewId: "builtin",
        agentShare: SHARE_OFF,
        connections: [OLLAMA],
      }),
    ).toEqual(OLLAMA);
  });

  it("allows remote jobs only through explicit per-connection share or legacy Agent share", () => {
    const forged = job({ from: "Mallory", origin: "Alex", targetOwner: "Alex" });
    expect(
      resolveAgentJobConnection(forged, {
        local: false,
        selfName: "Alex",
        crewId: "builtin",
        agentShare: SHARE_OFF,
        connections: [{ ...OLLAMA, shared: true }],
      }),
    ).toEqual({ ...OLLAMA, shared: true });
    expect(
      resolveAgentJobConnection(forged, {
        local: false,
        selfName: "Alex",
        crewId: "builtin",
        agentShare: { enabled: true, connectionId: OLLAMA.id, crewId: "" },
        connections: [OLLAMA],
      }),
    ).toEqual(OLLAMA);
    expect(
      resolveAgentJobConnection(forged, {
        local: false,
        selfName: "Alex",
        crewId: "builtin",
        agentShare: { ...SHARE_OFF, enabled: true, connectionId: "other" },
        connections: [OLLAMA],
      }),
    ).toBeUndefined();
  });

  it("ignores jobs addressed to another owner and disabled/other-agent connections", () => {
    expect(
      resolveAgentJobConnection(job({ targetOwner: "Bella" }), {
        local: false,
        selfName: "Alex",
        crewId: "builtin",
        agentShare: SHARE_OFF,
        connections: [{ ...OLLAMA, shared: true }],
      }),
    ).toBeUndefined();
    expect(
      resolveAgentJobConnection(job({ agent: "SomeoneElse" }), {
        local: false,
        selfName: "Alex",
        crewId: "builtin",
        agentShare: SHARE_OFF,
        connections: [{ ...OLLAMA, shared: true }],
      }),
    ).toBeUndefined();
    expect(
      resolveAgentJobConnection(job(), {
        local: true,
        selfName: "Alex",
        crewId: "builtin",
        agentShare: SHARE_OFF,
        connections: [{ ...OLLAMA, enabled: false }],
      }),
    ).toBeUndefined();
  });
});

describe("acceptAgentJob", () => {
  const theirs: AgentJobLineage = { provenance: "remote", rootId: "r" };

  function accept(options: {
    lineage?: AgentJobLineage;
    shared?: boolean;
    version?: AgentVersionGate;
    isNew?: boolean;
    closed?: boolean;
  }) {
    const seen: string[] = [];
    const accepted = acceptAgentJob(
      job(),
      "lineage" in options ? (options.lineage as AgentJobLineage) : theirs,
      options.version,
      {
        isNew: () => options.isNew ?? true,
        resolve: () => (options.shared === false ? undefined : OLLAMA),
        refuse: (_conn, reason) => seen.push(reason),
        closed: () => options.closed ?? true,
        admit: () => {
          seen.push("admit");
          return true;
        },
      },
    );
    return { accepted, seen };
  }

  it("checks closed agents after dedupe, sharing and version, before the limits", () => {
    const version = "run";
    expect(accept({ version })).toEqual({ accepted: false, seen: ["closed"] });
    expect(accept({ version: "update" })).toEqual({ accepted: false, seen: ["update"] });
    expect(accept({ version, shared: false })).toEqual({ accepted: false, seen: [] });
    expect(accept({ version, isNew: false })).toEqual({ accepted: false, seen: [] });
  });

  it("never turns the owner's own job away as closed", () => {
    expect(accept({ lineage: LOCAL_LINEAGE })).toEqual({ accepted: true, seen: ["admit"] });
  });

  it("treats a missing lineage as remote", () => {
    expect(accept({ lineage: undefined, version: "run" }).seen).toEqual(["closed"]);
  });

  it.each([undefined, "retry", "update"] as const)(
    "refuses a peer's request, before the limits, when the version check says %s",
    (version) => {
      expect(accept({ version, closed: false })).toEqual({
        accepted: false,
        seen: [version ?? "retry"],
      });
    },
  );
});
