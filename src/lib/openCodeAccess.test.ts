// An OpenCode server has its own file and shell tools, so it is the owner's alone.
import { describe, expect, it } from "vitest";
import {
  isConnectionSharedWithRoom,
  resolveAgentJobConnection,
  type AgentJobAuthInput,
} from "./agentJobAuth";
import { buildCrewAgentJob } from "./agentJobs";
import { ownShareLabel } from "./agentPresence";
import { validateConnection, type ConnectionEntry } from "./connections";
import { sharedConnectionsForCrew } from "./sharedAgents";

const BUILDER: ConnectionEntry = {
  id: "conn-oc",
  name: "Builder",
  kind: "agent",
  url: "http://127.0.0.1:4096",
  templateId: "opencode",
  // As stored by a version that still allowed sharing.
  shared: true,
};
const share = { enabled: true, connectionId: BUILDER.id, crewId: "" };
const job = buildCrewAgentJob({
  jobId: "job-builder1",
  from: "Alex",
  origin: "Alex",
  agent: "Builder",
  prompt: "read the readme",
})!;
const auth = (local: boolean, typed: boolean): AgentJobAuthInput => ({
  local,
  typed,
  selfName: "Alex",
  crewId: "crew",
  agentShare: share,
  connections: [BUILDER],
});

describe("OpenCode access", () => {
  it("runs what the owner typed", () => {
    expect(resolveAgentJobConnection(job, auth(true, true))).toBe(BUILDER);
  });

  it("refuses jobs from others and follow-ups nobody typed, also when shared before", () => {
    expect(resolveAgentJobConnection(job, auth(false, false))).toBeUndefined();
    expect(resolveAgentJobConnection(job, auth(true, false))).toBeUndefined();
  });

  it("is no longer shared or announced, whatever is stored", () => {
    expect(isConnectionSharedWithRoom(BUILDER, auth(true, true))).toBe(false);
    expect(sharedConnectionsForCrew([BUILDER], "crew")).toEqual([]);
    expect(ownShareLabel(share, "crew", [BUILDER])).toBeNull();
    const checked = validateConnection({ ...BUILDER });
    expect(checked.ok && checked.value.shared).toBeFalsy();
  });
});
