import {
  AGENT_JOB_MAX_HOPS,
  agentDisplayName,
  agentHandleFor,
  agentMatchesLabel,
  type CrewAgentJob,
} from "./agentJobs";
import { isConnectionEnabled, type ConnectionEntry } from "./connections";
import { isConnectionRunnable } from "./agentRunner";
import type { AgentShareSettings } from "./agentJobs";

/**
 * Who started the work a job belongs to: "local" for this device's user,
 * "remote" for any peer. Set at the entry point, then passed along
 * unchanged through chain steps and crew_chat relays; never read from the
 * job payload. Anything other than "local" is treated as remote.
 */
export type AgentJobProvenance = "local" | "remote";

export type AgentJobAuthInput = {
  /** Provenance from the CALL SITE, never derived from the job payload. */
  local: boolean;
  selfName: string;
  crewId: string;
  agentShare: AgentShareSettings;
  connections: ConnectionEntry[];
};

const runnable = (c: ConnectionEntry) =>
  (c.kind === "llm" || c.kind === "agent") && isConnectionRunnable(c);

/** Whether the owner shared this connection with the room's current crew. */
export function isConnectionSharedWithRoom(
  conn: ConnectionEntry,
  input: Pick<AgentJobAuthInput, "crewId" | "agentShare">,
): boolean {
  if (!runnable(conn) || !isConnectionEnabled(conn)) return false;
  const { agentShare, crewId } = input;
  return (
    (agentShare.enabled &&
      conn.id === agentShare.connectionId &&
      (!agentShare.crewId || agentShare.crewId === crewId)) ||
    (conn.shared === true && (!conn.crewId || conn.crewId === crewId))
  );
}

/**
 * Pick the connection that may execute an incoming agent job.
 *
 * SECURITY: `local` comes only from a user action on this device, or is
 * inherited from such a job by a chain step or crew_chat relay. Remote
 * jobs arrive through onAgentJob, stay remote at every hop, and must NEVER use `job.from`/`job.origin` to impersonate the owner and reach
 * unshared connections. Remote jobs can only run connections explicitly
 * shared via per-connection `shared: true` or legacy Agent share.
 */
export function resolveAgentJobConnection(
  job: CrewAgentJob,
  input: AgentJobAuthInput,
): ConnectionEntry | undefined {
  if (job.targetOwner && job.targetOwner !== input.selfName) {
    return undefined;
  }
  const allConns = input.connections;
  let conn: ConnectionEntry | undefined;
  const settings = input.agentShare;
  // Explicit legacy Agent-share allowlist (one connection).
  if (settings.enabled) {
    const sharedConn = allConns.find((c) => c.id === settings.connectionId);
    if (
      sharedConn &&
      runnable(sharedConn) &&
      isConnectionEnabled(sharedConn) &&
      agentMatchesLabel(sharedConn, job.agent) &&
      (!settings.crewId || settings.crewId === input.crewId)
    ) {
      conn = sharedConn;
    }
  }
  if (!conn) {
    // Per-connection shared flag (Agents room): any explicitly shared
    // runnable connection can be asked by the room (owner executes).
    conn = allConns.find(
      (c) =>
        runnable(c) &&
        isConnectionEnabled(c) &&
        c.shared === true &&
        agentMatchesLabel(c, job.agent) &&
        (!c.crewId || c.crewId === input.crewId),
    );
  }
  if (!conn && input.local) {
    // Local owner-initiated jobs (chat @mention / Ask form) may use any
    // enabled runnable connection on this device. Never remote jobs.
    conn = allConns.find(
      (c) =>
        runnable(c) &&
        isConnectionEnabled(c) &&
        agentMatchesLabel(c, job.agent),
    );
  }
  return conn;
}

/** Start a job built on this device: send it to the room and queue it here. */
export function startAgentJob(
  job: CrewAgentJob,
  provenance: AgentJobProvenance,
  deps: {
    broadcast: (job: CrewAgentJob) => void;
    receive: (job: CrewAgentJob, provenance: AgentJobProvenance) => void;
  },
): void {
  deps.broadcast(job);
  deps.receive(job, provenance);
}

export type RouteAgentChatOptions = {
  /** Provenance of the job whose agent wrote the message. */
  provenance: AgentJobProvenance;
  hops?: number;
  origin?: string;
  channelId?: string;
  fromAgent?: { name: string; owner: string; handle?: string };
};

export type RouteAgentChat = (
  text: string,
  opts: RouteAgentChatOptions,
) => { relayed: string[]; note: string };

/**
 * Relay the @mentions in a crew_chat message written by a running job.
 * Returns the tool result text for the model.
 */
export function relayAgentChat(
  input: {
    job: CrewAgentJob;
    provenance: AgentJobProvenance;
    message: string;
    channelId: string;
    fromAgent: { name: string; owner: string; handle?: string };
  },
  route: RouteAgentChat | null,
): string {
  const { job, provenance } = input;
  if (job.hops >= AGENT_JOB_MAX_HOPS) {
    return "Message posted. Mention relay skipped: hop limit reached.";
  }
  const routed = route?.(input.message, {
    provenance,
    hops: job.hops + 1,
    origin: job.origin,
    channelId: input.channelId,
    fromAgent: input.fromAgent,
  });
  return routed?.note ? `Message posted. ${routed.note}` : "Message posted.";
}

/**
 * `@handle (Owner)` names a running agent is told it can mention. A remote
 * job only learns about own agents that are shared with the room.
 */
export function agentChatPeers(
  self: ConnectionEntry,
  roster: Array<{ agent: string; owner: string; handle: string }>,
  input: AgentJobAuthInput,
): string[] {
  const selfAgent = agentDisplayName(self);
  const peers = roster
    .filter((s) =>
      s.owner === input.selfName
        ? input.local && s.agent !== selfAgent
        : true,
    )
    .map((s) => `@${s.handle} (${s.owner})`);
  const own = input.connections
    .filter(
      (c) =>
        c.id !== self.id &&
        runnable(c) &&
        isConnectionEnabled(c) &&
        (input.local || isConnectionSharedWithRoom(c, input)) &&
        agentDisplayName(c) !== selfAgent,
    )
    .map((c) => `@${agentHandleFor(c)} (${input.selfName})`);
  return [...new Set([...peers, ...own])].slice(0, 12);
}
