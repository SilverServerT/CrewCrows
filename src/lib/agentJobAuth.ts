import {
  agentMatchesLabel,
  agentShareCoversCrew,
  type CrewAgentJob,
} from "./agentJobs";
import { isConnectionEnabled, type ConnectionEntry } from "./connections";
import { isConnectionRunnable } from "./agentRunner";
import { isOwnerOnlyConnection } from "./claudeCode";
import type { AgentShareSettings } from "./agentJobs";
import type { AgentVersionGate } from "./peerVersion";

/**
 * Who started the work a job belongs to: "local" for this device's user,
 * "remote" for any peer. Set at the entry point, then passed along
 * unchanged; never read from the job payload. Anything other than "local" is
 * treated as remote.
 */
export type AgentJobProvenance = "local" | "remote";

/**
 * Provenance as jobs carry it. A remote one names the peer request it
 * belongs to; `rootId` is made on this device where the request enters
 * (RemoteJobLimiter.openRoot) and is never read from a message.
 */
export type AgentJobLineage =
  // `typed`: the owner wrote this very job.
  | { provenance: "local"; typed?: boolean }
  | { provenance: "remote"; rootId: string };

/** Only for a direct action of this device's user. */
export const LOCAL_LINEAGE: AgentJobLineage = {
  provenance: "local",
  typed: true,
};

/** A message the owner typed on this device. */
export function isOwnerTyped(lineage: AgentJobLineage): boolean {
  return lineage?.provenance === "local" && lineage.typed === true;
}

/** Owner-only connections take typed messages; all others take any job. */
export function lineageMayRun(
  conn: ConnectionEntry,
  lineage: AgentJobLineage,
): boolean {
  return !isOwnerOnlyConnection(conn) || isOwnerTyped(lineage);
}

export function isLocalLineage(
  lineage: AgentJobLineage,
): lineage is { provenance: "local" } {
  return lineage?.provenance === "local";
}

export type AgentJobAuthInput = {
  /** Provenance from the CALL SITE, never derived from the job payload. */
  local: boolean;
  /** Also from the call site: the owner typed this very job. */
  typed?: boolean;
  selfName: string;
  crewId: string;
  agentShare: AgentShareSettings;
  connections: ConnectionEntry[];
};

const runnable = (c: ConnectionEntry) =>
  (c.kind === "llm" || c.kind === "agent") && isConnectionRunnable(c);

/**
 * Pick the connection that may execute an incoming agent job.
 *
 * SECURITY: `local` comes only from a user action on this device. Remote
 * jobs arrive through onAgentJob, stay remote, and must NEVER use
 * `job.from`/`job.origin` to impersonate the owner and reach unshared
 * connections. Remote jobs can only run connections explicitly
 * shared via per-connection `shared: true` or legacy Agent share.
 * Owner-only connections (Claude Code) are never shared, whatever is stored,
 * and run only when `local` and `typed` are both true.
 */
export function resolveAgentJobConnection(
  job: CrewAgentJob,
  input: AgentJobAuthInput,
): ConnectionEntry | undefined {
  if (job.targetOwner && job.targetOwner !== input.selfName) {
    return undefined;
  }
  const ownerTyped = input.local && input.typed === true;
  const allConns = input.connections.filter(
    (c) => ownerTyped || !isOwnerOnlyConnection(c),
  );
  let conn: ConnectionEntry | undefined;
  const settings = input.agentShare;
  // Explicit legacy Agent-share allowlist (one connection).
  if (settings.enabled) {
    const sharedConn = allConns.find((c) => c.id === settings.connectionId);
    if (
      sharedConn &&
      !isOwnerOnlyConnection(sharedConn) &&
      runnable(sharedConn) &&
      isConnectionEnabled(sharedConn) &&
      agentMatchesLabel(sharedConn, job.agent) &&
      agentShareCoversCrew(settings, input.crewId)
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
        !isOwnerOnlyConnection(c) &&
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

/**
 * Whether a job may be queued here. A peer's job also needs "run" from the
 * version check of the connection it came on; without an answer it is refused.
 */
export function acceptAgentJob(
  job: CrewAgentJob,
  lineage: AgentJobLineage,
  versionGate: AgentVersionGate = "retry",
  deps: {
    isNew: (jobId: string) => boolean;
    resolve: () => ConnectionEntry | undefined;
    refuse: (
      conn: ConnectionEntry,
      reason: Exclude<AgentVersionGate, "run"> | "closed",
    ) => void;
    /** The owner takes no new work from whoever this is for. */
    closed: () => boolean;
    admit: (lineage: AgentJobLineage) => boolean;
  },
): boolean {
  if (!deps.isNew(job.jobId)) return false;
  const conn = deps.resolve();
  if (!conn) return false;
  if (!lineageMayRun(conn, lineage)) return false;
  if (!isLocalLineage(lineage)) {
    if (versionGate !== "run") {
      deps.refuse(conn, versionGate);
      return false;
    }
    // Before the limits, so a turned away job reserves nothing.
    if (deps.closed()) {
      deps.refuse(conn, "closed");
      return false;
    }
  }
  return deps.admit(lineage);
}

/** Start a job built on this device: send it to the room and queue it here. */
export function startAgentJob(
  job: CrewAgentJob,
  lineage: AgentJobLineage,
  deps: {
    broadcast: (job: CrewAgentJob) => void;
    receive: (
      job: CrewAgentJob,
      lineage: AgentJobLineage,
      versionGate: AgentVersionGate,
    ) => void;
  },
): void {
  deps.broadcast(job);
  // Built here, so there is no version to check. Only that is settled; the
  // lineage and its limits stay.
  deps.receive(job, lineage, "run");
}
