// The Claude Code connection is the owner's alone. One test per route a job
// could take to it.

import { describe, expect, it, vi } from "vitest";
import {
  acceptAgentJob,
  agentChatPeers,
  isConnectionSharedWithRoom,
  isOwnerTyped,
  LOCAL_LINEAGE,
  relayAgentChat,
  resolveAgentJobConnection,
  type AgentJobAuthInput,
  type AgentJobLineage,
} from "./agentJobAuth";
import { buildCrewAgentJob, type CrewAgentJob } from "./agentJobs";
import { ownShareLabel } from "./agentPresence";
import { buildAgentRoster } from "./agentRoster";
import { runAgentJobForConnection } from "./agentRunner";
import { validateConnection, type ConnectionEntry } from "./connections";
import { sharedConnectionsForCrew } from "./sharedAgents";

const CLAUDE: ConnectionEntry = {
  id: "conn-claude",
  name: "Claude Code",
  kind: "agent",
  url: "claude-code://local",
  templateId: "claude-code",
  // As stored data might claim.
  shared: true,
};

const SHARE_CLAUDE = { enabled: true, connectionId: CLAUDE.id, crewId: "" };
const SHARE_OFF = { enabled: false, connectionId: "", crewId: "" };

const job = (extra: Partial<CrewAgentJob> = {}): CrewAgentJob => ({
  ...buildCrewAgentJob({
    jobId: "job-claude01",
    from: "Alex",
    origin: "Alex",
    agent: "Claude Code",
    prompt: "read the readme",
  })!,
  ...extra,
});

const auth = (
  extra: Partial<AgentJobAuthInput> = {},
): AgentJobAuthInput => ({
  local: true,
  typed: true,
  selfName: "Alex",
  crewId: "crew",
  agentShare: SHARE_CLAUDE,
  connections: [CLAUDE],
  ...extra,
});

describe("Claude Code access", () => {
  it("runs a message the owner typed", () => {
    expect(isOwnerTyped(LOCAL_LINEAGE)).toBe(true);
    expect(resolveAgentJobConnection(job(), auth())).toBe(CLAUDE);
  });

  it("refuses a remote job, despite a stored share flag and the Agent share", () => {
    const forged = job({ from: "Alex", origin: "Alex", targetOwner: "Alex" });
    expect(
      resolveAgentJobConnection(forged, auth({ local: false, typed: false })),
    ).toBeUndefined();
    // Even if a caller got the two facts mixed up.
    expect(
      resolveAgentJobConnection(forged, auth({ local: false, typed: true })),
    ).toBeUndefined();
  });

  it("refuses a local job nobody typed: chain steps and agent relays", () => {
    expect(
      resolveAgentJobConnection(job(), auth({ typed: false })),
    ).toBeUndefined();
    expect(
      resolveAgentJobConnection(job(), auth({ typed: undefined })),
    ).toBeUndefined();
  });

  it("passes a relayed mention on as not typed", () => {
    const route = vi.fn((_text: string, _opts: { lineage: AgentJobLineage }) => ({
      relayed: [],
      note: "",
    }));
    relayAgentChat(
      {
        job: job(),
        lineage: LOCAL_LINEAGE,
        message: "@claude-code go",
        channelId: "c",
        fromAgent: { name: "Ollama", owner: "Alex" },
      },
      route,
    );
    const passed = route.mock.calls[0][1].lineage;
    expect(passed.provenance).toBe("local");
    expect(isOwnerTyped(passed)).toBe(false);
  });

  it("is checked again when the job is queued", () => {
    const deps = {
      isNew: () => true,
      resolve: () => CLAUDE,
      refuse: vi.fn(),
      closed: () => false,
      admit: () => true,
    };
    expect(acceptAgentJob(job(), LOCAL_LINEAGE, "run", deps)).toBe(true);
    expect(
      acceptAgentJob(job(), { provenance: "local" }, "run", deps),
    ).toBe(false);
    expect(
      acceptAgentJob(job(), { provenance: "remote", rootId: "r" }, "run", deps),
    ).toBe(false);
    expect(deps.refuse).not.toHaveBeenCalled();
  });

  it("is never shared, listed for others or offered to another agent", () => {
    expect(isConnectionSharedWithRoom(CLAUDE, auth())).toBe(false);
    expect(sharedConnectionsForCrew([CLAUDE], "crew")).toEqual([]);
    expect(ownShareLabel(SHARE_CLAUDE, "crew", [CLAUDE])).toBeNull();
    const self: ConnectionEntry = {
      id: "o",
      name: "Ollama",
      kind: "llm",
      url: "http://127.0.0.1:1/",
      model: "m",
    };
    expect(
      agentChatPeers(self, [], auth({ connections: [self, CLAUDE] })),
    ).toEqual([]);
    const roster = buildAgentRoster({
      connections: [CLAUDE],
      idsWithSecret: new Set(),
      crewId: "crew",
      displayName: "Alex",
      agentShare: SHARE_CLAUDE,
      ownSharedLabel: null,
      peerSharedAnnouncements: {},
    });
    expect(roster.sharedAgents).toEqual([]);
    expect(roster.sidebarAgents[0]?.shared).toBe(false);
  });

  it("drops a stored share flag when the connection is loaded or saved", () => {
    const checked = validateConnection({ ...CLAUDE });
    expect(checked.ok && checked.value.shared).toBeFalsy();
  });

  it("is refused by the runner without the typed mark", async () => {
    const bridge = {
      claudeCodeRun: vi.fn(async () => ({ ok: true as const, text: "hi" })),
      claudeCodeCancel: vi.fn(async () => {}),
    };
    const run = (ownerTyped: boolean | undefined, provenance: "local" | "remote") =>
      runAgentJobForConnection(
        {
          connection: CLAUDE,
          prompt: "q",
          jobId: "job-claude01",
          provenance,
          ownerTyped,
        },
        { claudeCode: bridge },
      );
    await expect(run(undefined, "local")).rejects.toThrow(/only you/i);
    await expect(run(true, "remote")).rejects.toThrow(/only you/i);
    expect(bridge.claudeCodeRun).not.toHaveBeenCalled();
    await expect(run(true, "local")).resolves.toBe("hi");
  });

  it("keeps other connections shareable", () => {
    const other: ConnectionEntry = {
      id: "o",
      name: "Ollama",
      kind: "llm",
      url: "http://127.0.0.1:1/",
      model: "m",
      shared: true,
    };
    expect(
      resolveAgentJobConnection(
        job({ agent: "Ollama" }),
        auth({ local: false, typed: false, agentShare: SHARE_OFF, connections: [other] }),
      ),
    ).toBe(other);
  });
});
