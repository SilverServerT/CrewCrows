/**
 * Limits on agent work that other people cause on this device. The owner's
 * own jobs never pass through here.
 *
 * A request from a peer gets a root when it enters (`openRoot`). Its relays
 * and chain steps carry that root and share one budget. Nothing is keyed by
 * a name, job id or channel, because peers choose those. Counters last until
 * the app restarts.
 */

/** Relays and chain steps one request may cause. */
export const REMOTE_FOLLOW_UPS_PER_REQUEST = 8;
/** Jobs from others that may wait to run. */
export const REMOTE_MAX_WAITING = 12;
/** Runs caused by others on this device per rolling window. */
export const REMOTE_RUNS_PER_HOUR = 60;
export const REMOTE_RUN_WINDOW_MS = 60 * 60 * 1000;
/** At most one notice to the owner per gap. */
export const LIMIT_NOTICE_GAP_MS = 10 * 60 * 1000;
/** At most one status error in the room per gap. */
export const LIMIT_STATUS_GAP_MS = 60 * 1000;
/** Requests whose budget is remembered; the oldest is refused after that. */
const MAX_ROOTS = 500;

export type RemoteJobRefusal = "unknown-root" | "queue-full" | "hourly-limit";

/** Monotonic, so changing the system clock cannot stretch or reset a window. */
const monotonicNow = (): number => performance.now();

export class RemoteJobLimiter {
  /** Follow-ups left per open root. */
  private roots = new Map<string, number>();
  private runs: number[] = [];
  private waiting = 0;
  private nextRoot = 1;
  private readonly now: () => number;

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? monotonicNow;
  }

  /** Register a request that just arrived from a peer. */
  openRoot(): string {
    const rootId = `root-${this.nextRoot}`;
    this.nextRoot += 1;
    this.roots.set(rootId, REMOTE_FOLLOW_UPS_PER_REQUEST);
    if (this.roots.size > MAX_ROOTS) {
      const oldest = this.roots.keys().next().value;
      if (oldest !== undefined) this.roots.delete(oldest);
    }
    return rootId;
  }

  /** Forget a request that was not accepted, so it cannot push out others. */
  closeRoot(rootId: string): void {
    this.roots.delete(rootId);
  }

  /** Use one follow-up of the request; false when none is left. */
  takeFollowUp(rootId: string): boolean {
    const left = this.roots.get(rootId) ?? 0;
    if (left <= 0) return false;
    this.roots.set(rootId, left - 1);
    return true;
  }

  /** Reserve a run here. After "ok", call `started` or `dropped` exactly once. */
  admit(rootId: string): "ok" | RemoteJobRefusal {
    if (!this.roots.has(rootId)) return "unknown-root";
    if (this.waiting >= REMOTE_MAX_WAITING) return "queue-full";
    const oldest = this.now() - REMOTE_RUN_WINDOW_MS;
    this.runs = this.runs.filter((at) => at > oldest);
    if (this.runs.length + this.waiting >= REMOTE_RUNS_PER_HOUR) {
      return "hourly-limit";
    }
    this.waiting += 1;
    return "ok";
  }

  /** An admitted job left the queue. */
  started(): void {
    this.waiting = Math.max(0, this.waiting - 1);
    this.runs = [...this.runs, this.now()];
  }

  /** An admitted job will not run: no run is counted and its request ends. */
  dropped(rootId: string): void {
    this.waiting = Math.max(0, this.waiting - 1);
    this.closeRoot(rootId);
  }
}

/** Returns true at most once per `gapMs`. */
export function createThrottle(
  gapMs: number,
  now: () => number = monotonicNow,
): () => boolean {
  let last: number | null = null;
  return () => {
    const at = now();
    if (last !== null && at - last < gapMs) return false;
    last = at;
    return true;
  };
}

/**
 * Returns true at most once per `gapMs` for the same key, and at most `max`
 * times per `windowMs` for all keys together. `gapMs` must not exceed
 * `windowMs`, so only the calls inside the window need to be remembered.
 */
export function createKeyedThrottle(
  limits: { gapMs: number; max: number; windowMs: number },
  now: () => number = monotonicNow,
): (key: string) => boolean {
  let allowed: Array<{ key: string; at: number }> = [];
  return (key) => {
    const at = now();
    allowed = allowed.filter((entry) => at - entry.at < limits.windowMs);
    if (allowed.length >= limits.max) return false;
    if (allowed.some((e) => e.key === key && at - e.at < limits.gapMs)) {
      return false;
    }
    allowed = [...allowed, { key, at }];
    return true;
  };
}

/**
 * Runs jobs one at a time. The owner's jobs go before waiting jobs of
 * others, so a full queue of theirs delays the owner by one job at most.
 */
export function createJobQueue() {
  type Job = () => Promise<void>;
  let own: Job[] = [];
  let others: Job[] = [];
  let running = false;

  const drain = async (): Promise<void> => {
    if (running) return;
    running = true;
    for (;;) {
      let job: Job | undefined;
      if (own.length > 0) [job, ...own] = own;
      else [job, ...others] = others;
      if (!job) break;
      try {
        await job();
      } catch {
        // Jobs report their own errors; the next one runs either way.
      }
    }
    running = false;
  };

  return {
    add: (isOwn: boolean, job: Job): void => {
      if (isOwn) own = [...own, job];
      else others = [...others, job];
      void drain();
    },
  };
}
