import { describe, expect, it } from "vitest";
import { FifoQueue } from "./audioQueue";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("FifoQueue", () => {
  it("runs tasks strictly in order, one at a time", async () => {
    const queue = new FifoQueue();
    const events: string[] = [];
    const gate1 = deferred<void>();
    const gate2 = deferred<void>();
    const p1 = queue.enqueue(async () => {
      events.push("start-1");
      await gate1.promise;
      events.push("end-1");
      return 1;
    });
    const p2 = queue.enqueue(async () => {
      events.push("start-2");
      await gate2.promise;
      events.push("end-2");
      return 2;
    });
    const p3 = queue.enqueue(async () => {
      events.push("start-3");
      events.push("end-3");
      return 3;
    });

    await Promise.resolve();
    expect(events).toEqual(["start-1"]);
    gate1.resolve();
    await p1;
    await Promise.resolve();
    expect(events).toEqual(["start-1", "end-1", "start-2"]);
    gate2.resolve();
    await expect(p2).resolves.toBe(2);
    await expect(p3).resolves.toBe(3);
    expect(events).toEqual([
      "start-1",
      "end-1",
      "start-2",
      "end-2",
      "start-3",
      "end-3",
    ]);
  });

  it("continues after a failed task", async () => {
    const queue = new FifoQueue();
    const events: string[] = [];
    const fail = queue.enqueue(async () => {
      events.push("fail");
      throw new Error("boom");
    });
    const after = queue.enqueue(async () => {
      events.push("after");
      return "ok";
    });
    await expect(fail).rejects.toThrow("boom");
    await expect(after).resolves.toBe("ok");
    expect(events).toEqual(["fail", "after"]);
  });
});
