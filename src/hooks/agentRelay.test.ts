import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  acceptAgentJob,
  agentChatPeers,
  relayAgentChat,
  resolveAgentJobConnection,
  LOCAL_LINEAGE,
  startAgentJob,
  type AgentJobLineage,
  type AgentJobProvenance,
} from "../lib/agentJobAuth";
import {
  AGENT_JOB_MAX_HOPS,
  agentDisplayName,
  buildCrewAgentJob,
  newAgentJobId,
  nextJobAfterResult,
  type AgentShareSettings,
  type CrewAgentJob,
} from "../lib/agentJobs";
import {
  REMOTE_FOLLOW_UPS_PER_REQUEST,
  REMOTE_RUNS_PER_HOUR,
  RemoteJobLimiter,
} from "../lib/agentJobLimits";
import type { AgentVersionGate } from "../lib/peerVersion";
import { allowsAgentWriteTools } from "../lib/buildRoomAccess";
import {
  mcpConnectionsForJob,
  saveConnections,
  type ConnectionEntry,
} from "../lib/connections";
import type { Session } from "../lib/invite";
import { useAgentChat } from "./useAgentChat";

const SELF = "Alex";
const CREW = "builtin";
const CHANNEL = "build";

function agent(name: string, extra: Partial<ConnectionEntry> = {}): ConnectionEntry {
  return {
    id: `conn-${name.toLowerCase()}`,
    name,
    kind: "llm",
    url: `http://localhost:11434/${name.toLowerCase()}`,
    templateId: "ollama",
    model: "qwen3.5:9b",
    enabled: true,
    ...extra,
  };
}

const FRONT = agent("Front", { shared: true });
const HELPER = agent("Helper", { shared: true });
const PRIVATE = agent("Private");
const MCP: ConnectionEntry = {
  id: "conn-mcp",
  name: "Tools",
  kind: "mcp",
  url: "http://localhost:9000/mcp",
  enabled: true,
};
const SHARE_OFF: AgentShareSettings = {
  enabled: false,
  connectionId: "",
  crewId: "",
};

type Run = { agent: string; mcp: string[]; write: boolean; hops: number };
type RosterEntry = { agent: string; owner: string; handle: string };

/**
 * Same wiring as AppShell with the model replaced by scripted crew_chat
 * messages: the real useAgentChat hook, relay, dispatch and gating code.
 */
function rig(
  connections: ConnectionEntry[],
  opts: {
    says?: Record<string, string>;
    roster?: RosterEntry[];
    agentShare?: AgentShareSettings;
  } = {},
) {
  expect(saveConnections(connections)).not.toBe(false);
  const runs: Run[] = [];
  const sent: CrewAgentJob[] = [];
  const dispatchChannels: Array<string | undefined> = [];
  const notes: string[] = [];
  const limiter = new RemoteJobLimiter();
  const takeFollowUp = (lineage: AgentJobLineage) =>
    lineage?.provenance === "local" || limiter.takeFollowUp(lineage?.rootId);
  const agentShare = opts.agentShare ?? SHARE_OFF;
  const auth = (local: boolean) => ({
    local,
    selfName: SELF,
    crewId: CREW,
    agentShare,
    connections,
  });

  const execute = (job: CrewAgentJob, lineage: AgentJobLineage) => {
    const local = lineage?.provenance === "local";
    const conn = resolveAgentJobConnection(job, auth(local));
    if (!conn) return;
    const name = agentDisplayName(conn);
    runs.push({
      agent: name,
      mcp: mcpConnectionsForJob(connections, local, CREW).map((c) => c.name),
      write: allowsAgentWriteTools(
        { read: true, write: true, allowRemoteWrite: false },
        local,
      ),
      hops: job.hops,
    });
    const message = opts.says?.[name];
    if (message) {
      notes.push(
        relayAgentChat(
          {
            job,
            lineage,
            message,
            channelId: CHANNEL,
            fromAgent: { name, owner: SELF },
          },
          hook.routeAgentChat,
        ),
      );
    }
    const next = nextJobAfterResult(job, "done");
    if (next && takeFollowUp(lineage)) execute(next, lineage);
  };

  const seen = new Set<string>();
  const refusals: string[] = [];
  /** receiveAgentJob of AppShell, with an empty queue. */
  const receive = (
    job: CrewAgentJob,
    lineage: AgentJobLineage,
    versionGate?: AgentVersionGate,
  ) => {
    const local = lineage?.provenance === "local";
    const accepted = acceptAgentJob(job, lineage, versionGate, {
      isNew: (id) => !seen.has(id) && Boolean(seen.add(id)),
      resolve: () => resolveAgentJobConnection(job, auth(local)),
      refuse: (conn, reason) =>
        refusals.push(`${agentDisplayName(conn)}: ${reason}`),
      closed: () => false,
      admit: (from) =>
        from?.provenance === "local" || limiter.admit(from?.rootId) === "ok",
    });
    if (!accepted) return;
    if (!local) limiter.started();
    execute(job, lineage);
  };

  let captured: ReturnType<typeof useAgentChat> | undefined;
  function Probe() {
    captured = useAgentChat({
      appendChat: () => undefined,
      refreshConnections: () => undefined,
      takeFollowUp,
      dispatchAgentJob: (lineage, target, prompt, _step, _echo, owner, ctx) => {
        dispatchChannels.push(ctx?.channelId);
        const job = buildCrewAgentJob({
          jobId: newAgentJobId(),
          from: ctx?.from ?? SELF,
          origin: ctx?.origin,
          agent: target,
          targetOwner: owner,
          channelId: CHANNEL,
          prompt,
          hops: ctx?.hops ?? 0,
        });
        if (!job) throw new Error("job invalid");
        startAgentJob(job, lineage, {
          broadcast: (j) => sent.push(j),
          receive,
        });
      },
      setMediaNotice: () => undefined,
      channelIdRef: { current: CHANNEL },
      sessionRef: { current: { displayName: SELF } as Session },
      sharedAgentsRef: { current: opts.roster ?? [] },
      lastAgentAnswerRef: { current: {} },
      crewRef: { current: { id: CREW } },
      agentShareRef: { current: agentShare },
    });
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  const hook = captured!;

  const start = (
    provenance: AgentJobProvenance,
    extra: Partial<CrewAgentJob> = {},
  ) => {
    // The payload always claims to come from the owner.
    const job = buildCrewAgentJob({
      jobId: newAgentJobId(),
      from: SELF,
      origin: SELF,
      agent: "Front",
      channelId: CHANNEL,
      prompt: "hello",
      ...extra,
    });
    if (!job) throw new Error("job invalid");
    execute(
      job,
      provenance === "local"
        ? LOCAL_LINEAGE
        : provenance === "remote"
          ? { provenance, rootId: limiter.openRoot() }
          : provenance,
    );
  };
  /** A job from a peer; without a gate nobody checked its connection. */
  const arrive = (versionGate?: AgentVersionGate) => {
    const job = buildCrewAgentJob({
      jobId: newAgentJobId(),
      from: SELF,
      origin: SELF,
      agent: "Front",
      channelId: CHANNEL,
      prompt: "hello",
    });
    if (!job) throw new Error("job invalid");
    receive(job, { provenance: "remote", rootId: limiter.openRoot() }, versionGate);
  };
  return {
    runs, sent, dispatchChannels, notes, hook, start, auth,
    arrive, refusals, limiter,
  };
}

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("crew_chat relay provenance", () => {
  it("does not reach an unshared agent from a remote job", () => {
    const r = rig([FRONT, PRIVATE, MCP], { says: { Front: "@private hi" } });
    r.start("remote");
    expect(r.runs.map((x) => x.agent)).toEqual(["Front"]);
    expect(r.sent).toEqual([]);
    expect(r.notes[0]).toContain("no agent matches");
  });

  it("gives a shared agent only remote rights when a remote job relays to it", () => {
    const r = rig([FRONT, HELPER, MCP], { says: { Front: "@helper hi" } });
    r.start("remote");
    expect(r.runs).toEqual([
      { agent: "Front", mcp: [], write: false, hops: 0 },
      { agent: "Helper", mcp: [], write: false, hops: 1 },
    ]);
  });

  it("stays remote through nested relays and chain steps", () => {
    const r = rig([FRONT, HELPER, agent("Third", { shared: true }), PRIVATE, MCP], {
      says: { Helper: "@third hi", Third: "@private hi" },
    });
    r.start("remote", { chain: [{ agent: "Helper", prompt: "next" }] });
    expect(r.runs.map((x) => x.agent)).toEqual(["Front", "Helper", "Third"]);
    expect(r.runs.every((x) => !x.write && x.mcp.length === 0)).toBe(true);
  });

  it("keeps local rights when a local job relays", () => {
    const r = rig([FRONT, PRIVATE, MCP], { says: { Front: "@private hi" } });
    r.start("local");
    expect(r.runs).toEqual([
      { agent: "Front", mcp: ["Tools"], write: true, hops: 0 },
      { agent: "Private", mcp: ["Tools"], write: true, hops: 1 },
    ]);
  });

  it("keeps a user's own chat @mention local", () => {
    const r = rig([PRIVATE, MCP]);
    r.hook.routeChat("@private hi");
    expect(r.runs).toEqual([
      { agent: "Private", mcp: ["Tools"], write: true, hops: 0 },
    ]);
  });

  it("prefers a room agent over an unshared own agent with the same handle", () => {
    const roster = [{ agent: "Private", owner: "Bella", handle: "private" }];
    const says = { Front: "@private hi" };
    const remote = rig([FRONT, PRIVATE], { says, roster });
    remote.start("remote");
    expect(remote.sent.map((j) => j.targetOwner)).toEqual(["Bella"]);
    const local = rig([FRONT, PRIVATE], { says, roster });
    local.start("local");
    expect(local.sent.map((j) => j.targetOwner)).toEqual([SELF]);
  });

  it("lets a remote job relay to the legacy Agent-share connection", () => {
    const r = rig([FRONT, PRIVATE, MCP], {
      says: { Front: "@private hi" },
      agentShare: { enabled: true, connectionId: PRIVATE.id, crewId: CREW },
    });
    r.start("remote");
    expect(r.runs[1]).toEqual({ agent: "Private", mcp: [], write: false, hops: 1 });
  });

  it("ignores own roster entries that are not shared with this crew", () => {
    const r = rig([FRONT, PRIVATE], {
      says: { Front: "@private hi" },
      roster: [{ agent: "Private", owner: SELF, handle: "private" }],
      agentShare: { enabled: true, connectionId: PRIVATE.id, crewId: "other" },
    });
    r.start("remote");
    expect(r.sent).toEqual([]);
  });

  it("treats missing provenance as remote", () => {
    const r = rig([FRONT, PRIVATE, MCP], { says: { Front: "@private hi" } });
    r.start(undefined as unknown as AgentJobProvenance);
    expect(r.runs).toEqual([{ agent: "Front", mcp: [], write: false, hops: 0 }]);
  });

  it("names the originating channel for the relayed job", () => {
    const r = rig([FRONT, HELPER], { says: { Front: "@helper hi" } });
    r.start("local");
    expect(r.dispatchChannels).toEqual([CHANNEL]);
  });

  it("spends one follow-up per relay and chain step of a remote request", () => {
    // Two agents that keep answering each other, with chain steps on top.
    const says = { Front: "@helper hi", Helper: "@front hi" };
    const chain = [
      { agent: "Front", prompt: "again" },
      { agent: "Front", prompt: "again" },
    ];
    const remote = rig([FRONT, HELPER], { says });
    remote.start("remote", { chain });
    expect(remote.runs).toHaveLength(1 + REMOTE_FOLLOW_UPS_PER_REQUEST);
    expect(remote.notes.join("\n")).toContain("follow-up limit");
    const local = rig([FRONT, HELPER], { says });
    local.start("local", { chain });
    expect(local.runs.length).toBeGreaterThan(
      1 + REMOTE_FOLLOW_UPS_PER_REQUEST,
    );
  });

  it("cannot relay to itself or twice to one agent through an alias", () => {
    const aliased = agent("Box", { shared: true, agentName: "Helper" });
    const self = rig([aliased], { says: { Helper: "@box hi" } });
    self.start("remote", { agent: "Helper" });
    expect(self.runs).toHaveLength(1);
    expect(self.notes[0]).toContain("Skipped self-mention");
    const twice = rig([FRONT, aliased], { says: { Front: "@box @helper hi" } });
    twice.start("remote");
    expect(twice.runs.map((x) => x.agent)).toEqual(["Front", "Helper"]);
  });

  it("stops relaying at the hop limit", () => {
    const r = rig([FRONT, HELPER], { says: { Front: "@helper hi" } });
    r.start("remote", { hops: AGENT_JOB_MAX_HOPS });
    expect(r.runs).toHaveLength(1);
    expect(r.notes[0]).toContain("hop limit");
  });
});

describe("version check of a peer's request and its relays", () => {
  const says = { Front: "@helper hi" };

  it("lets a checked request relay to another own shared agent, still remote", () => {
    const r = rig([FRONT, HELPER, MCP], { says });
    r.arrive("run");
    expect(r.refusals).toEqual([]);
    expect(r.runs).toEqual([
      { agent: "Front", mcp: [], write: false, hops: 0 },
      { agent: "Helper", mcp: [], write: false, hops: 1 },
    ]);
  });

  it("counts that relay against the limits on others", () => {
    const r = rig([FRONT, HELPER], { says });
    const used = r.limiter.openRoot();
    for (let i = 0; i < REMOTE_RUNS_PER_HOUR - 1; i += 1) {
      expect(r.limiter.admit(used)).toBe("ok");
      r.limiter.started();
    }
    // One run is left: the request itself takes it, its relay gets none.
    r.arrive("run");
    expect(r.runs.map((x) => x.agent)).toEqual(["Front"]);
  });

  it("does not relay to an own agent that is not shared", () => {
    const r = rig([FRONT, PRIVATE], { says: { Front: "@private hi" } });
    r.arrive("run");
    expect(r.runs.map((x) => x.agent)).toEqual(["Front"]);
  });

  it.each([undefined, "retry", "update"] as const)(
    "refuses a peer's request when the check says %s",
    (gate) => {
      const r = rig([FRONT, HELPER], { says });
      r.arrive(gate);
      expect(r.runs).toEqual([]);
      expect(r.sent).toEqual([]);
      expect(r.refusals).toEqual([`Front: ${gate ?? "retry"}`]);
      // Refused before it could use up a run.
      expect(r.limiter.admit(r.limiter.openRoot())).toBe("ok");
    },
  );
});

describe("agentChatPeers", () => {
  const roster = [
    { agent: "Front", owner: SELF, handle: "front" },
    { agent: "Private", owner: SELF, handle: "private" },
    { agent: "Coder", owner: "Bella", handle: "coder" },
  ];

  it("offers a remote job only shared own agents and room agents", () => {
    const { auth } = rig([FRONT, HELPER, PRIVATE]);
    expect(agentChatPeers(FRONT, roster, auth(false))).toEqual([
      "@coder (Bella)",
      "@helper (Alex)",
    ]);
  });

  it("offers a local job every runnable own agent", () => {
    const { auth } = rig([FRONT, HELPER, PRIVATE]);
    expect(agentChatPeers(FRONT, roster, auth(true)).sort()).toEqual([
      "@coder (Bella)",
      "@helper (Alex)",
      "@private (Alex)",
    ]);
  });
});

describe("where closed agents are checked", () => {
  const job = buildCrewAgentJob({
    jobId: "job-closed",
    from: "Sam",
    agent: "Bot",
    prompt: "hi",
  }) as CrewAgentJob;
  const theirs: AgentJobLineage = { provenance: "remote", rootId: "r" };

  function run(options: {
    lineage?: AgentJobLineage;
    shared?: boolean;
    version?: AgentVersionGate;
    isNew?: boolean;
  }) {
    const seen: string[] = [];
    const accepted = acceptAgentJob(job, options.lineage ?? theirs, options.version ?? "run", {
      isNew: () => options.isNew ?? true,
      resolve: () =>
        options.shared === false ? undefined : ({ name: "Bot" } as ConnectionEntry),
      refuse: (_conn, reason) => seen.push(reason),
      closed: () => true,
      admit: () => {
        seen.push("admit");
        return true;
      },
    });
    return { accepted, seen };
  }

  it("after dedupe, sharing and version, and before the limits", () => {
    expect(run({})).toEqual({ accepted: false, seen: ["closed"] });
    expect(run({ version: "update" })).toEqual({ accepted: false, seen: ["update"] });
    expect(run({ shared: false })).toEqual({ accepted: false, seen: [] });
    expect(run({ isNew: false })).toEqual({ accepted: false, seen: [] });
  });

  it("never for the owner's own job", () => {
    expect(run({ lineage: LOCAL_LINEAGE })).toEqual({ accepted: true, seen: ["admit"] });
  });
});
