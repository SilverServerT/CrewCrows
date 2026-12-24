/**
 * What the agents run and have waiting on this device, and whether they still
 * take requests from others. One board per app run, not per shell: the closed
 * state outlives room and crew switches, a restart opens again. Only the
 * local user's buttons call `endNow`, `endAfterQueue` and `openAgain`.
 */

import { agentDisplayName, type CrewAgentJob } from "./agentJobs";
import type { ConnectionEntry } from "./connections";

export type AgentWorkMode = "open" | "finishing" | "ended";

export type AgentWorkSnapshot = {
  mode: AgentWorkMode;
  /** `askedBy` null: the owner's own question. */
  running: { agent: string; askedBy: string | null } | null;
  waiting: number;
};

export type AgentWorkStep = { job: CrewAgentJob; conn: ConnectionEntry };

export type AgentWorkEntry = AgentWorkStep & {
  askedBy: string | null;
  /** Request of another person this belongs to; null for the owner's own. */
  rootId: string | null;
  /** True once this is another person's job and the owner left its crew. */
  gone: () => boolean;
  /** Free the limiter slot of a job that will now never run. */
  onDropped: () => void;
  /** Tell whoever asked that the owner ended it. */
  onEnded: (step: AgentWorkStep) => void;
};

export type AgentWorkItem = {
  readonly signal: AbortSignal;
  /** False when it was ended while it waited: do not run it. */
  start(): boolean;
  /** A chain step became the running job. */
  step(next: AgentWorkStep): void;
  done(): void;
};

type Tracked = {
  entry: AgentWorkEntry;
  current: AgentWorkStep;
  running: boolean;
  controller: AbortController;
};

export function createAgentWork() {
  let mode: AgentWorkMode = "open";
  let items: readonly Tracked[] = [];
  let listeners: ReadonlyArray<() => void> = [];
  let view: AgentWorkSnapshot = { mode, running: null, waiting: 0 };

  const emit = () => {
    const live = items.filter((t) => !t.entry.gone());
    const shown = live.find((t) => t.running) ?? live[0];
    view = {
      mode,
      running: shown
        ? {
            agent: agentDisplayName(shown.current.conn),
            askedBy: shown.entry.askedBy,
          }
        : null,
      waiting: live.filter((t) => t !== shown && !t.running).length,
    };
    for (const listener of listeners) listener();
  };

  const remove = (gone: readonly Tracked[]) => {
    items = items.filter((t) => !gone.includes(t));
  };

  /** Stop these: abort what runs, free the slots of what waits. */
  const stop = (stopped: readonly Tracked[]) => {
    remove(stopped);
    for (const t of stopped) {
      t.controller.abort();
      if (!t.running) t.entry.onDropped();
    }
  };

  return {
    add(entry: AgentWorkEntry): AgentWorkItem {
      const tracked: Tracked = {
        entry,
        current: { job: entry.job, conn: entry.conn },
        running: false,
        controller: new AbortController(),
      };
      items = [...items, tracked];
      emit();
      return {
        signal: tracked.controller.signal,
        start() {
          if (!items.includes(tracked)) return false;
          tracked.running = true;
          emit();
          return true;
        },
        step(next) {
          tracked.current = next;
          emit();
        },
        done() {
          if (!items.includes(tracked)) return;
          remove([tracked]);
          emit();
        },
      };
    },

    /** Stop everything, the owner's jobs included, and close to others. */
    endNow() {
      mode = "ended";
      const all = items;
      stop(all);
      for (const t of all) {
        if (!t.entry.gone()) t.entry.onEnded(t.current);
      }
      emit();
    },

    /** Finish what runs and waits, take nothing new from others. */
    endAfterQueue() {
      mode = "finishing";
      emit();
    },

    openAgain() {
      mode = "open";
      emit();
    },

    /** Silently stop what belongs to a crew the owner has left. */
    sweep() {
      stop(items.filter((t) => t.entry.gone()));
      emit();
    },

    /**
     * Whether a request is turned away. `rootId` is null for the owner's own.
     * While the queue finishes, work it already holds may still continue.
     */
    refuses(rootId: string | null): boolean {
      if (rootId === null || mode === "open") return false;
      return !(
        mode === "finishing" && items.some((t) => t.entry.rootId === rootId)
      );
    },

    subscribe(listener: () => void): () => void {
      listeners = [...listeners, listener];
      return () => {
        listeners = listeners.filter((l) => l !== listener);
      };
    },

    snapshot: (): AgentWorkSnapshot => view,
  };
}

export const agentWork = createAgentWork();

/**
 * Sweep after a shell unmounted. Deferred, because StrictMode unmounts a live
 * shell and mounts it again at once.
 */
export function sweepWhenLeft(
  inCrewRef: { readonly current: boolean },
  work: { sweep: () => void } = agentWork,
): void {
  queueMicrotask(() => {
    if (!inCrewRef.current) work.sweep();
  });
}
