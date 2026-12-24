import { describe, expect, it, vi } from "vitest";
import { createAgentWork, sweepWhenLeft, type AgentWorkEntry } from "./agentWork";
import type { CrewAgentJob } from "./agentJobs";
import type { ConnectionEntry } from "./connections";

const step = (name: string) => ({
  job: { jobId: `job-${name}` } as CrewAgentJob,
  conn: { name } as ConnectionEntry,
});

function entry(name: string, extra: Partial<AgentWorkEntry> = {}): AgentWorkEntry {
  return {
    ...step(name),
    askedBy: "Alex",
    rootId: `root-${name}`,
    gone: () => false,
    onDropped: vi.fn(),
    onEnded: vi.fn(),
    ...extra,
  };
}

describe("agent work board", () => {
  it("shows the running job, who asked and how many wait", () => {
    const work = createAgentWork();
    const seen: number[] = [];
    work.subscribe(() => seen.push(work.snapshot().waiting));
    expect(work.snapshot()).toEqual({ mode: "open", running: null, waiting: 0 });
    const first = work.add(entry("Bot"));
    work.add(entry("Other", { askedBy: null, rootId: null }));
    expect(first.start()).toBe(true);
    expect(work.snapshot()).toEqual({
      mode: "open",
      running: { agent: "Bot", askedBy: "Alex" },
      waiting: 1,
    });
    expect(seen.length).toBeGreaterThan(0);
  });

  it("gives the same snapshot object until something changes", () => {
    const work = createAgentWork();
    work.add(entry("Bot"));
    expect(work.snapshot()).toBe(work.snapshot());
  });

  it("follows a chain step", () => {
    const work = createAgentWork();
    const one = entry("Bot");
    const item = work.add(one);
    item.start();
    item.step(step("Next"));
    expect(work.snapshot().running?.agent).toBe("Next");
    work.endNow();
    expect(one.onEnded).toHaveBeenCalledWith(step("Next"));
  });

  it("End now aborts the running job, drops waiting ones and closes", () => {
    const work = createAgentWork();
    const running = entry("Run");
    const waiting = entry("Wait");
    const a = work.add(running);
    const b = work.add(waiting);
    a.start();
    work.endNow();
    expect(a.signal.aborted).toBe(true);
    expect(running.onEnded).toHaveBeenCalledTimes(1);
    expect(running.onDropped).not.toHaveBeenCalled();
    expect(waiting.onEnded).toHaveBeenCalledTimes(1);
    expect(waiting.onDropped).toHaveBeenCalledTimes(1);
    expect(b.start()).toBe(false);
    a.done();
    work.endNow();
    work.sweep();
    expect(waiting.onDropped).toHaveBeenCalledTimes(1);
    expect(work.snapshot()).toEqual({ mode: "ended", running: null, waiting: 0 });
  });

  it("End after queue keeps the jobs and lets only their follow-ups in", () => {
    const work = createAgentWork();
    const item = work.add(entry("Bot"));
    item.start();
    work.endAfterQueue();
    expect(item.signal.aborted).toBe(false);
    expect(work.refuses("root-Bot")).toBe(false);
    expect(work.refuses("root-new")).toBe(true);
    expect(work.refuses(null)).toBe(false);
    item.done();
    expect(work.refuses("root-Bot")).toBe(true);
  });

  it("is closed to everybody else after End now, until opened again", () => {
    const work = createAgentWork();
    work.add(entry("Bot"));
    expect(work.refuses("root-new")).toBe(false);
    work.endNow();
    expect(work.refuses("root-Bot")).toBe(true);
    expect(work.refuses(null)).toBe(false);
    work.openAgain();
    expect(work.refuses("root-new")).toBe(false);
    expect(work.snapshot().mode).toBe("open");
  });

  it("sweeps silently what belongs to a crew the owner left", () => {
    const work = createAgentWork();
    let left = false;
    const running = entry("Run", { gone: () => left });
    const waiting = entry("Wait", { gone: () => left });
    const own = entry("Own", { askedBy: null, rootId: null });
    const a = work.add(running);
    work.add(waiting);
    const c = work.add(own);
    a.start();
    left = true;
    work.sweep();
    work.sweep();
    expect(a.signal.aborted).toBe(true);
    expect(running.onEnded).not.toHaveBeenCalled();
    expect(waiting.onEnded).not.toHaveBeenCalled();
    expect(waiting.onDropped).toHaveBeenCalledTimes(1);
    expect(c.signal.aborted).toBe(false);
    expect(own.onDropped).not.toHaveBeenCalled();
    expect(work.snapshot()).toMatchObject({ mode: "open", running: { agent: "Own" } });
  });
});

describe("sweeping on unmount", () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("sweeps once the shell is really gone", async () => {
    const work = { sweep: vi.fn() };
    const inCrew = { current: true };
    inCrew.current = false;
    sweepWhenLeft(inCrew, work);
    await tick();
    expect(work.sweep).toHaveBeenCalledTimes(1);
  });

  it("does nothing on the StrictMode unmount of a live shell", async () => {
    const work = { sweep: vi.fn() };
    const inCrew = { current: true };
    // Cleanup and setup run back to back.
    inCrew.current = false;
    sweepWhenLeft(inCrew, work);
    inCrew.current = true;
    await tick();
    expect(work.sweep).not.toHaveBeenCalled();
  });
});
