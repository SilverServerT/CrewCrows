import {
  shouldAppendAgentResult,
  type CrewAgentJob,
  type CrewAgentResult,
} from "./agentJobs";
import type { AgentJobProvenance } from "./agentJobAuth";

/** What this device remembers about a job, to judge results that name it. */
export type KnownAgentJob = {
  /** Channel the job belongs to; results may only be filed there. */
  channelId?: string;
  /** Only this owner's device may answer, when set. */
  targetOwner?: string;
  /** Started by this device's user, or by a relay/chain of such a job. */
  byUser: boolean;
};

/**
 * Jobs seen on this device, by id. The user's own jobs, relays and chain
 * steps of peers' jobs, and jobs received from peers are stored apart and
 * capped apart, so work caused by peers can neither overwrite nor push out
 * what is known about the user's jobs.
 */
export class AgentJobLedger {
  private own = new Map<string, KnownAgentJob>();
  private relayed = new Map<string, KnownAgentJob>();
  private peers = new Map<string, KnownAgentJob>();
  /** Jobs that ran (or wait to run) here, with the owner name used. */
  private runs = new Map<string, string>();
  private readonly cap: number;

  constructor(cap = 200) {
    this.cap = cap;
  }

  private remember<T>(store: Map<string, T>, jobId: string, known: T): void {
    if (store.has(jobId)) return;
    store.set(jobId, known);
    if (store.size > this.cap) {
      const oldest = store.keys().next().value;
      if (oldest !== undefined) store.delete(oldest);
    }
  }

  /** Record a job this device sends out: user action, relay or chain step. */
  rememberOwn(job: CrewAgentJob, provenance: AgentJobProvenance): void {
    const byUser = provenance === "local";
    this.remember(byUser ? this.own : this.relayed, job.jobId, {
      channelId: job.channelId,
      targetOwner: job.targetOwner,
      byUser,
    });
  }

  /**
   * Record a job received from a peer in `arrivalChannelId` and return it
   * bound to that channel. Null (ignore the job) when it names another
   * channel: peers only act in the channel they share with this device.
   */
  acceptPeer(job: CrewAgentJob, arrivalChannelId: string): CrewAgentJob | null {
    if (job.channelId && job.channelId !== arrivalChannelId) return null;
    this.remember(this.peers, job.jobId, {
      channelId: arrivalChannelId,
      targetOwner: job.targetOwner,
      byUser: false,
    });
    return { ...job, channelId: arrivalChannelId };
  }

  /** Record that this device runs the job, answering as `ownerName`. */
  markRunHere(jobId: string, ownerName: string): void {
    this.remember(this.runs, jobId, ownerName);
  }

  /** Owner name this device runs or ran the job under, if it did. */
  ranHereAs(jobId: string): string | undefined {
    return this.runs.get(jobId);
  }

  /** Whether this device sent the job itself (its room echo is ignored). */
  isOwn(jobId: string): boolean {
    return this.own.has(jobId) || this.relayed.has(jobId);
  }

  get(jobId: string): KnownAgentJob | undefined {
    return (
      this.own.get(jobId) ?? this.relayed.get(jobId) ?? this.peers.get(jobId)
    );
  }
}

/**
 * Dedupe key of a result. Per owner, so an answer sent under one name cannot
 * use up the answer of another.
 */
export function agentResultKey(result: CrewAgentResult): string {
  return `${result.jobId}:${result.owner}`;
}

/** Where a result is filed and what else it may do on this device. */
export type AgentResultPlacement = {
  channelId: string;
  /** Ran on this device: the only results that chime and are spoken. */
  executedHere: boolean;
  /** May become the target of the user's next follow-up line. */
  followUp: boolean;
};

/** Placement of a result this device just produced. Null: nothing to show. */
export function placeOwnAgentResult(
  result: CrewAgentResult,
  known: KnownAgentJob | undefined,
  currentChannelId: string | null,
): AgentResultPlacement | null {
  const channelId = result.channelId ?? currentChannelId;
  if (!channelId || !shouldAppendAgentResult(result)) return null;
  return { channelId, executedHere: true, followUp: known?.byUser === true };
}

/**
 * Placement of a result received from a peer, or null to drop it. Every
 * field of the result is peer-controlled, so what it may do comes from the
 * remembered job. An unknown job (joined after it was asked, lost envelope)
 * is treated as belonging to the current channel: its answer still shows
 * there, but it can reach no other channel and is no follow-up target.
 */
export function placePeerAgentResult(
  result: CrewAgentResult,
  input: {
    known: KnownAgentJob | undefined;
    /** Set when this device runs or ran the job (`ranHereAs`). */
    ranHereAs: string | undefined;
    selfName: string;
    currentChannelId: string;
    /**
     * The owner the message named. `result.owner` is its connection's name,
     * which differs when that person took another name while the agent ran.
     */
    claimedOwner?: string;
  },
): AgentResultPlacement | null {
  const { known, ranHereAs, selfName } = input;
  // Results of this device are placed directly, never through the room. A
  // namesake (or the user's second device) may answer jobs that ran there.
  const names = [result.owner, input.claimedOwner];
  const inOwnName = names.includes(selfName);
  if (ranHereAs !== undefined && (inOwnName || names.includes(ranHereAs))) {
    return null;
  }
  const target = known?.targetOwner;
  if (target && !names.includes(target)) return null;
  const channelId = known?.channelId ?? input.currentChannelId;
  if (result.channelId && result.channelId !== channelId) return null;
  if (!shouldAppendAgentResult(result)) return null;
  return {
    channelId,
    executedHere: false,
    followUp:
      known?.byUser === true &&
      !inOwnName &&
      (!target || result.owner === target),
  };
}
