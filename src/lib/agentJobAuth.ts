import { agentMatchesLabel, type CrewAgentJob } from "./agentJobs";
import { isConnectionEnabled, type ConnectionEntry } from "./connections";
import { isConnectionRunnable } from "./agentRunner";
import type { AgentShareSettings } from "./agentJobs";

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

/**
 * Pick the connection that may execute an incoming agent job.
 *
 * SECURITY: `local` comes only from the local dispatch path (or an
 * inherited local chain step). Remote jobs arrive through onAgentJob and
 * must NEVER use `job.from`/`job.origin` to impersonate the owner and reach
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
