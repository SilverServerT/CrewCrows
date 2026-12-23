/**
 * Minimal FIFO async queue used for speech playback. Tasks run strictly
 * one at a time in call order; a rejected/stopped task never blocks later
 * tasks (callers handle their own result).
 */
export class FifoQueue {
  private tail: Promise<void> = Promise.resolve();

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task, task);
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
