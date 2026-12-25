import type { WhisperIntakeJob } from "./desktop";

/**
 * Playback queue for external whispers (LAN intake and cloud worker).
 *
 * The source keeps a whisper until it is acknowledged and delivers it again
 * to the next shell or connection, so it is acknowledged only once it was
 * played or deliberately dropped. Each AppShell opens one inbox and closes
 * it on unmount; the ledger is shared by all of them.
 */

/** Playback tries before a whisper that keeps failing is dropped. */
export const WHISPER_MAX_ATTEMPTS = 3;
/** Wait before each retry. */
export const WHISPER_RETRY_DELAYS_MS = [5_000, 30_000];
/** Sources hold at most 20 whispers for 10 minutes: 500 is ample. */
const MAX_FINISHED = 500;
const MAX_ARRIVALS = 500;

/**
 * - played: heard in full, or posted to chat
 * - dropped: can never be played (invalid, undecodable)
 * - failed: worth another try
 * - unheard: stopped before any sound
 * - cut: stopped while playing
 */
export type WhisperOutcome =
  | "played"
  | "dropped"
  | "failed"
  | "unheard"
  | "cut";

/** Set on a speech result when playback was stopped rather than finished. */
export type SpeechStopped = "unheard" | "cut";

export function speechOutcome(result: {
  ok: boolean;
  error?: string;
  stopped?: SpeechStopped;
}): WhisperOutcome {
  return result.stopped ?? (result.ok ? "played" : "failed");
}

/**
 * Room a whisper goes to: the one it asks for, else the open one. Null when
 * there is none, or when this crew has no such room: do not pick another.
 */
export function whisperRoom(
  asked: string | undefined,
  open: string | null,
  rooms: readonly string[],
): string | null {
  if (!asked) return open;
  return rooms.includes(asked) ? asked : null;
}

/** What happened to each whisper on this device since the app started. */
export function createWhisperLedger() {
  const finished = new Set<string>();
  const failures = new Map<string, number>();
  /** Crew each waiting whisper arrived in; null when none was open. */
  const arrivals = new Map<string, string | null>();
  const openedCrews = new Set<string>();
  return {
    opened: (crewId: string): void => {
      openedCrews.add(crewId);
    },
    /** No other crew was open since the app started. */
    isOnlyCrew: (crewId: string): boolean =>
      openedCrews.size === 1 && openedCrews.has(crewId),
    /** Record where a whisper arrived. Later deliveries do not change it. */
    arrived: (id: string, crewId: string | null): void => {
      if (arrivals.has(id)) return;
      arrivals.set(id, crewId);
      if (arrivals.size > MAX_ARRIVALS) {
        const oldest = arrivals.keys().next().value;
        if (oldest !== undefined) arrivals.delete(oldest);
      }
    },
    arrivedIn: (id: string): string | null => arrivals.get(id) ?? null,
    isFinished: (id: string): boolean => finished.has(id),
    finish: (id: string): void => {
      failures.delete(id);
      arrivals.delete(id);
      finished.add(id);
      if (finished.size > MAX_FINISHED) {
        const oldest = finished.values().next().value;
        if (oldest !== undefined) finished.delete(oldest);
      }
    },
    failures: (id: string): number => failures.get(id) ?? 0,
    addFailure: (id: string): number => {
      const count = (failures.get(id) ?? 0) + 1;
      failures.set(id, count);
      return count;
    },
  };
}

export type WhisperLedger = ReturnType<typeof createWhisperLedger>;
export type WhisperAck = () => unknown;
export type WhisperPlay = (
  job: WhisperIntakeJob,
  context: {
    /** False on a retry, so the arrival sound is not repeated. */
    firstTry: boolean;
    /** Arrived in this crew. Others must not reach this crew's room. */
    mayPublish: boolean;
    /** False once the shell is gone: start nothing more. */
    isOpen: () => boolean;
  },
) => Promise<WhisperOutcome>;

async function sendAck(ack: WhisperAck): Promise<void> {
  try {
    await ack();
  } catch {
    // Not delivered: the source sends the whisper again, and the ledger
    // then acknowledges it without playing it.
  }
}

export function createWhisperInbox(options: {
  ledger: WhisperLedger;
  /** Crew this shell shows. */
  crewId: string;
  play: WhisperPlay;
  /** A whisper was dropped after its last failed try. */
  onGiveUp: (job: WhisperIntakeJob) => void;
}) {
  const { ledger, crewId, play, onGiveUp } = options;
  ledger.opened(crewId);
  /** Whispers held here, with the acknowledgement of the last delivery. */
  const held = new Map<string, WhisperAck>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let open = true;
  let tail: Promise<void> = Promise.resolve();
  const isOpen = () => open;

  const finish = (id: string) => {
    const ack = held.get(id);
    held.delete(id);
    ledger.finish(id);
    if (ack) void sendAck(ack);
  };

  const playOnce = async (job: WhisperIntakeJob): Promise<WhisperOutcome> => {
    try {
      const firstTry = ledger.failures(job.id) === 0;
      const mayPublish = ledger.arrivedIn(job.id) === crewId;
      return await play(job, { firstTry, mayPublish, isOpen });
    } catch {
      return "failed";
    }
  };

  const run = async (job: WhisperIntakeJob): Promise<void> => {
    let outcome: WhisperOutcome = "unheard";
    while (open && outcome === "unheard") outcome = await playOnce(job);
    if (outcome === "played" || outcome === "dropped") {
      finish(job.id);
      return;
    }
    // Closing the shell interrupted it: the next shell gets it again.
    if (!open) return;
    if (outcome === "cut") {
      finish(job.id);
      return;
    }
    const failures = ledger.addFailure(job.id);
    if (failures >= WHISPER_MAX_ATTEMPTS) {
      finish(job.id);
      onGiveUp(job);
      return;
    }
    const timer = setTimeout(
      () => {
        timers.delete(timer);
        enqueue(job);
      },
      WHISPER_RETRY_DELAYS_MS[failures - 1] ?? 0,
    );
    timers.add(timer);
  };

  const enqueue = (job: WhisperIntakeJob) => {
    const work = () => run(job);
    tail = tail.then(work, work);
  };

  return {
    /**
     * `arrivedHere` is false for whispers that were already waiting when
     * this shell opened. If another crew was open before, they may have
     * been meant for that one.
     */
    receive: (
      job: WhisperIntakeJob,
      ack: WhisperAck,
      { arrivedHere = true }: { arrivedHere?: boolean } = {},
    ): void => {
      if (!open || !job || typeof job.id !== "string") return;
      if (ledger.isFinished(job.id)) {
        void sendAck(ack);
        return;
      }
      const mine = arrivedHere || ledger.isOnlyCrew(crewId);
      ledger.arrived(job.id, mine ? crewId : null);
      const known = held.has(job.id);
      held.set(job.id, ack);
      if (!known) enqueue(job);
    },
    /** Stop without acknowledging what was not played yet. */
    close: (): void => {
      open = false;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      held.clear();
    },
  };
}

export type WhisperInbox = ReturnType<typeof createWhisperInbox>;
