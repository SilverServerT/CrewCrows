import { isAgentGuest, isScreenShareLabel } from "./vdo";

/**
 * Peers tell each other which CrewCrows version they run (`crewVersion` over
 * sendData), so an old app can be pointed out and an own update looked for.
 *
 * This helps honest users. It is NOT a security boundary: a peer can claim
 * any version. Never relax another check because of a version, and never take
 * a URL, a version to install or any other instruction from one.
 */

/**
 * Compatibility number of this build. Raise it by hand, only for a change
 * between peers that older apps cannot handle. It exists next to the app
 * version because unreleased builds still carry the last released version.
 * 0 stands for apps that send no version at all (releases up to 1.24.0).
 */
export const CREW_COMPAT = 1;

/** Lowest compat whose agent requests are run on this device. */
export const MIN_AGENT_COMPAT = 1;

/** How long a Crew peer whose channel is open may stay silent. */
export const VERSION_GRACE_MS = 15_000;
/** Tries per round; the data channel may still be closed for the first ones. */
export const VERSION_SEND_DELAYS_MS: readonly number[] = [
  0, 2_000, 5_000, 9_000, 14_000,
];
/** At most one answer per connection in this time. */
const ANSWER_GAP_MS = 1_000;
/** How long an agent job waits for the version of a peer that just joined. */
export const AGENT_VERSION_WAIT_MS = 4_000;
/** Agent jobs that may wait for a version at the same time. */
export const MAX_WAITING_JOBS = 12;
/** Connections remembered before VDO lists them. */
const MAX_UNLISTED = 100;

const MAX_COMPAT = 10_000;
const VERSION_MAX_LENGTH = 32;
const VERSION_PATTERN =
  /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})(-[0-9A-Za-z][0-9A-Za-z.-]*)?$/;

export type CrewVersion = { app: string; compat: number };
/** `ask` requests an answer. Answers never ask, so there can be no loop. */
export type CrewVersionMessage = CrewVersion & { ask?: true };

export type PeerVersionStatus =
  | ({ kind: "known" } & CrewVersion)
  /** A Crew app that sent other Crew data but no version in time. */
  | { kind: "old" }
  /** Just joined, or not a Crew app (such as a browser guest). */
  | { kind: "unknown" };

export type AgentVersionGate = "run" | "update" | "retry";

/** Strict: this comes from a peer. Null when anything is off. */
export function parseCrewVersion(
  value: unknown,
): (CrewVersion & { ask: boolean }) | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { app, compat, ask } = value as Record<string, unknown>;
  if (typeof app !== "string" || app.length > VERSION_MAX_LENGTH) return null;
  if (!VERSION_PATTERN.test(app)) return null;
  if (typeof compat !== "number" || !Number.isInteger(compat)) return null;
  if (compat < 0 || compat > MAX_COMPAT) return null;
  if (ask !== undefined && typeof ask !== "boolean") return null;
  return { app, compat, ask: ask === true };
}

/** Negative when `a` is older. A pre-release is older than its release. */
export function compareVersions(a: string, b: string): number {
  const left = VERSION_PATTERN.exec(a);
  const right = VERSION_PATTERN.exec(b);
  if (!left || !right) return 0;
  for (const part of [1, 2, 3]) {
    const diff = Number(left[part]) - Number(right[part]);
    if (diff !== 0) return diff;
  }
  return Number(!left[4]) - Number(!right[4]);
}

export function isOlderThanOurs(peer: CrewVersion, ours: CrewVersion): boolean {
  if (peer.compat !== ours.compat) return peer.compat < ours.compat;
  return compareVersions(peer.app, ours.app) < 0;
}

export function isNewerThanOurs(peer: CrewVersion, ours: CrewVersion): boolean {
  return peer.compat > ours.compat || compareVersions(peer.app, ours.app) > 0;
}

/** Tooltip for an outdated peer, or null when there is nothing to mark. */
export function peerVersionMark(
  status: PeerVersionStatus,
  ours: CrewVersion,
): string | null {
  if (status.kind === "unknown") return null;
  if (status.kind === "old" || status.compat < MIN_AGENT_COMPAT) {
    return "Uses an older CrewCrows version. Chat and calls work, but agents shared from this device won't answer them until they update.";
  }
  if (!isOlderThanOurs(status, ours)) return null;
  return `Uses CrewCrows ${status.app}, older than yours. Some features may not work until they update.`;
}

export function outdatedNotice(names: readonly string[]): string {
  const [first, ...others] = names;
  const who =
    others.length === 0
      ? `${first} uses`
      : `${first} and ${others.length} ${others.length === 1 ? "other person" : "others"} use`;
  return `${who} an older CrewCrows version. Chat and calls still work, but some features may not until they update.`;
}

/** True the first time it is asked about a person (by display name). */
export function createPersonNotices(max = 200): (name: string) => boolean {
  const seen = new Set<string>();
  return (name) => {
    const key = name.trim().toLowerCase();
    // Names come from peers, so the number of notices is limited as well.
    if (!key || seen.has(key) || seen.size >= max) return false;
    seen.add(key);
    return true;
  };
}

type ListedPeer = { uuid: string; label?: string; connected: boolean };

/** A named person's guest: no screen, agent voice or presence page. */
export function isVersionedGuest(peer: ListedPeer): boolean {
  const label = peer.label?.trim();
  if (!label || label === "CrewPresence") return false;
  return !isScreenShareLabel(label) && !isAgentGuest(undefined, label);
}

function carriesCrewData(data: Record<string, unknown>): boolean {
  return Object.keys(data).some((key) => /^crew[A-Z]/.test(key));
}

type Timer = ReturnType<typeof setTimeout>;
type Waiter = { answer: (gate: AgentVersionGate) => void; timer: Timer };
type Connection = {
  listed: boolean;
  asked: boolean;
  /** Sent Crew data, so it is a Crew app and its channel is open. */
  isCrewApp: boolean;
  graceOver: boolean;
  version: CrewVersion | null;
  answeredAt: number | null;
  sendTimers: Timer[];
  graceTimer?: Timer;
  waiters: Waiter[];
};

/**
 * Versions per real connection (the `UUID` VDO.Ninja reports with received
 * data), never per name. An entry ends with its connection.
 */
export class PeerVersionTracker {
  private connections = new Map<string, Connection>();
  private waiting = 0;
  private readonly deps: {
    ours: CrewVersion;
    send: (uuid: string, message: CrewVersionMessage) => void;
    onChange?: () => void;
  };

  constructor(deps: PeerVersionTracker["deps"]) {
    this.deps = deps;
  }

  /** The connections VDO.Ninja lists now; the others that were listed ended. */
  setPeers(peers: readonly ListedPeer[]): void {
    const connected = new Map(
      peers.filter((p) => p.connected).map((p) => [p.uuid, p]),
    );
    for (const [uuid, conn] of [...this.connections]) {
      if (conn.listed && !connected.has(uuid)) this.drop(uuid);
    }
    for (const [uuid, peer] of connected) {
      const conn = this.ensure(uuid);
      conn.listed = true;
      if (conn.asked || conn.version || !isVersionedGuest(peer)) continue;
      this.ask(uuid, conn);
    }
  }

  /** Any data received from a connection. */
  receive(uuid: string, data: Record<string, unknown>): void {
    if (!carriesCrewData(data)) return;
    const conn = this.ensure(uuid);
    const message = parseCrewVersion(data.crewVersion);
    if (message) this.learn(uuid, conn, message);
    if (conn.isCrewApp) return;
    conn.isCrewApp = true;
    if (conn.version) return;
    // The channel is open now, so earlier tries may have been too early.
    this.ask(uuid, conn);
    conn.graceTimer = setTimeout(() => {
      conn.graceOver = true;
      this.deps.onChange?.();
    }, VERSION_GRACE_MS);
  }

  /** Our own guest (re)joined: its connections may be new to the others. */
  rejoined(): void {
    for (const [uuid, conn] of this.connections) {
      if (conn.asked || conn.version) this.ask(uuid, conn);
    }
  }

  /** We left the channel. */
  reset(): void {
    for (const uuid of [...this.connections.keys()]) this.drop(uuid);
  }

  statusOf(uuid: string): PeerVersionStatus {
    const conn = this.connections.get(uuid);
    if (conn?.version) return { kind: "known", ...conn.version };
    return { kind: conn?.graceOver ? "old" : "unknown" };
  }

  /**
   * Decide about an agent job that arrived on `uuid`. Answers at once when the
   * version is known, else after a short wait. Never answers when the
   * connection ends first: the job is dropped.
   */
  gateAgentJob(
    uuid: string | null,
    answer: (gate: AgentVersionGate) => void,
  ): void {
    const gate = uuid ? this.agentGate(uuid) : "retry";
    if (!uuid || gate !== "retry" || this.waiting >= MAX_WAITING_JOBS) {
      answer(gate);
      return;
    }
    const conn = this.ensure(uuid);
    const waiter: Waiter = {
      answer,
      timer: setTimeout(() => {
        conn.waiters = conn.waiters.filter((w) => w !== waiter);
        this.waiting -= 1;
        answer(this.agentGate(uuid));
      }, AGENT_VERSION_WAIT_MS),
    };
    conn.waiters = [...conn.waiters, waiter];
    this.waiting += 1;
  }

  private agentGate(uuid: string): AgentVersionGate {
    const status = this.statusOf(uuid);
    if (status.kind === "unknown") return "retry";
    if (status.kind === "old") return "update";
    return status.compat >= MIN_AGENT_COMPAT ? "run" : "update";
  }

  private learn(
    uuid: string,
    conn: Connection,
    { app, compat, ask }: CrewVersion & { ask: boolean },
  ): void {
    const changed = conn.version?.app !== app || conn.version.compat !== compat;
    conn.version = { app, compat };
    clearTimeout(conn.graceTimer);
    if (ask) this.answer(uuid, conn);
    if (!changed) return;
    this.deps.onChange?.();
    const waiters = this.takeWaiters(conn);
    for (const waiter of waiters) waiter.answer(this.agentGate(uuid));
  }

  private answer(uuid: string, conn: Connection): void {
    const now = performance.now();
    if (conn.answeredAt !== null && now - conn.answeredAt < ANSWER_GAP_MS) return;
    conn.answeredAt = now;
    this.send(uuid, this.deps.ours);
  }

  /** Send ours and ask for theirs, again until it is known. Bounded. */
  private ask(uuid: string, conn: Connection): void {
    conn.asked = true;
    conn.sendTimers.forEach(clearTimeout);
    const message: CrewVersionMessage = { ...this.deps.ours, ask: true };
    const [, ...retries] = VERSION_SEND_DELAYS_MS;
    conn.sendTimers = retries.map((delay) =>
      setTimeout(() => {
        if (!conn.version) this.send(uuid, message);
      }, delay),
    );
    this.send(uuid, message);
  }

  private send(uuid: string, message: CrewVersionMessage): void {
    try {
      this.deps.send(uuid, message);
    } catch {
      // Transport not ready; a later try or their question makes up for it.
    }
  }

  private ensure(uuid: string): Connection {
    const existing = this.connections.get(uuid);
    if (existing) return existing;
    const unlisted = [...this.connections].filter(([, c]) => !c.listed);
    if (unlisted.length >= MAX_UNLISTED) this.drop(unlisted[0][0]);
    const conn: Connection = {
      listed: false,
      asked: false,
      isCrewApp: false,
      graceOver: false,
      version: null,
      answeredAt: null,
      sendTimers: [],
      waiters: [],
    };
    this.connections.set(uuid, conn);
    return conn;
  }

  private takeWaiters(conn: Connection): Waiter[] {
    const { waiters } = conn;
    conn.waiters = [];
    this.waiting -= waiters.length;
    for (const waiter of waiters) clearTimeout(waiter.timer);
    return waiters;
  }

  private drop(uuid: string): void {
    const conn = this.connections.get(uuid);
    if (!conn) return;
    this.connections.delete(uuid);
    conn.sendTimers.forEach(clearTimeout);
    clearTimeout(conn.graceTimer);
    this.takeWaiters(conn);
    if (conn.version || conn.graceOver) this.deps.onChange?.();
  }
}

/** What the asker reads when a job is not run. Fixed texts, no peer data. */
export type AgentRefusalReason =
  | Exclude<AgentVersionGate, "run">
  /** The owner ended the job, or takes no requests from others. */
  | "ended"
  | "closed";

export const AGENT_REFUSAL_TEXT: Record<AgentRefusalReason, string> = {
  update: "Update CrewCrows to use shared agents here.",
  retry:
    "Couldn't check your CrewCrows version yet. Please ask again in a few seconds.",
  ended: "Ended by the owner before it finished.",
  closed: "Not taking questions right now.",
};

/** Refusals in the room: one per connection per gap, few in total. */
export const REFUSAL_LIMITS = { gapMs: 3_000, max: 5, windowMs: 10_000 };
