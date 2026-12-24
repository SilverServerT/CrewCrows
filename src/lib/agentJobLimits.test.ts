import { describe, expect, it } from "vitest";
import {
  createKeyedThrottle,
  createJobQueue,
  createThrottle,
  REMOTE_FOLLOW_UPS_PER_REQUEST,
  REMOTE_MAX_WAITING,
  REMOTE_RUNS_PER_HOUR,
  REMOTE_RUN_WINDOW_MS,
  RemoteJobLimiter,
} from "./agentJobLimits";

function setup() {
  let time = 0;
  const limiter = new RemoteJobLimiter({ now: () => time });
  return { limiter, advance: (ms: number) => void (time += ms) };
}

describe("RemoteJobLimiter", () => {
  it("uses the agreed defaults", () => {
    expect([
      REMOTE_FOLLOW_UPS_PER_REQUEST,
      REMOTE_MAX_WAITING,
      REMOTE_RUNS_PER_HOUR,
      REMOTE_RUN_WINDOW_MS,
    ]).toEqual([8, 12, 60, 3_600_000]);
  });

  it("refuses roots it did not open", () => {
    const { limiter } = setup();
    expect(limiter.takeFollowUp("root-1")).toBe(false);
    expect(limiter.admit("root-1")).toBe("unknown-root");
    const root = limiter.openRoot();
    limiter.closeRoot(root);
    expect(limiter.takeFollowUp(root)).toBe(false);
    expect(limiter.admit(root)).toBe("unknown-root");
  });

  it("shares one follow-up budget over a whole request", () => {
    const { limiter } = setup();
    const root = limiter.openRoot();
    const other = limiter.openRoot();
    for (let i = 0; i < REMOTE_FOLLOW_UPS_PER_REQUEST; i += 1) {
      expect(limiter.takeFollowUp(root)).toBe(true);
    }
    expect(limiter.takeFollowUp(root)).toBe(false);
    expect(limiter.takeFollowUp(other)).toBe(true);
  });

  it("frees the slot of a dropped job without counting a run", () => {
    const { limiter } = setup();
    const roots = Array.from({ length: REMOTE_MAX_WAITING }, () => {
      const root = limiter.openRoot();
      expect(limiter.admit(root)).toBe("ok");
      return root;
    });
    for (const root of roots) limiter.dropped(root);
    expect(limiter.takeFollowUp(roots[0])).toBe(false);
    for (let i = 0; i < REMOTE_RUNS_PER_HOUR; i += 1) {
      expect(limiter.admit(limiter.openRoot())).toBe("ok");
      limiter.started();
    }
    expect(limiter.admit(limiter.openRoot())).toBe("hourly-limit");
  });

  it("caps waiting jobs across all requests", () => {
    const { limiter } = setup();
    for (let i = 0; i < REMOTE_MAX_WAITING; i += 1) {
      expect(limiter.admit(limiter.openRoot())).toBe("ok");
    }
    expect(limiter.admit(limiter.openRoot())).toBe("queue-full");
    limiter.started();
    expect(limiter.admit(limiter.openRoot())).toBe("ok");
  });

  it("caps runs in a rolling hour, counting admitted jobs that still wait", () => {
    const { limiter, advance } = setup();
    for (let i = 0; i < REMOTE_RUNS_PER_HOUR - 1; i += 1) {
      expect(limiter.admit(limiter.openRoot())).toBe("ok");
      limiter.started();
      advance(1000);
    }
    expect(limiter.admit(limiter.openRoot())).toBe("ok"); // waits
    expect(limiter.admit(limiter.openRoot())).toBe("hourly-limit");
    limiter.started();
    expect(limiter.admit(limiter.openRoot())).toBe("hourly-limit");
    // Only the oldest run has left the window: room for exactly one more.
    advance(REMOTE_RUN_WINDOW_MS - (REMOTE_RUNS_PER_HOUR - 1) * 1000);
    expect(limiter.admit(limiter.openRoot())).toBe("ok");
    expect(limiter.admit(limiter.openRoot())).toBe("hourly-limit");
  });

  it("keeps a running request alive while others are refused and closed", () => {
    const { limiter } = setup();
    const root = limiter.openRoot();
    limiter.admit(root);
    for (let i = 0; i < 1000; i += 1) limiter.closeRoot(limiter.openRoot());
    expect(limiter.takeFollowUp(root)).toBe(true);
  });
});

describe("createThrottle", () => {
  it("allows one event per gap, however often it is asked", () => {
    let time = 5;
    const allow = createThrottle(100, () => time);
    expect([allow(), allow()]).toEqual([true, false]);
    time += 99;
    expect(allow()).toBe(false);
    time += 1;
    expect([allow(), allow()]).toEqual([true, false]);
  });
});

describe("createJobQueue", () => {
  it("runs one job at a time and the owner's jobs before waiting others", async () => {
    const queue = createJobQueue();
    const log: string[] = [];
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    queue.add(false, async () => {
      log.push("remote 1 start");
      await gate;
      log.push("remote 1 end");
    });
    queue.add(false, async () => void log.push("remote 2"));
    queue.add(true, async () => {
      log.push("own 1");
      throw new Error("a failed job must not stop the queue");
    });
    const last = new Promise<void>((resolve) => {
      queue.add(true, async () => void log.push("own 2"));
      queue.add(false, async () => resolve());
    });
    release();
    await last;
    expect(log).toEqual([
      "remote 1 start",
      "remote 1 end",
      "own 1",
      "own 2",
      "remote 2",
    ]);
  });
});

describe("createKeyedThrottle", () => {
  const setupKeyed = () => {
    let time = 0;
    const allow = createKeyedThrottle(
      { gapMs: 3_000, max: 3, windowMs: 10_000 },
      () => time,
    );
    return { allow, advance: (ms: number) => void (time += ms) };
  };

  it("answers a second person at once, the same one after the gap", () => {
    const { allow, advance } = setupKeyed();
    expect([allow("a"), allow("b"), allow("a")]).toEqual([true, true, false]);
    advance(3_000);
    expect(allow("a")).toBe(true);
  });

  it("bounds all keys together and recovers", () => {
    const { allow, advance } = setupKeyed();
    expect(["a", "b", "c", "d"].map(allow)).toEqual([true, true, true, false]);
    advance(10_000);
    expect(allow("d")).toBe(true);
  });
});
