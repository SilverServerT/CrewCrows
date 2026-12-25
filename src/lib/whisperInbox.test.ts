import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WhisperIntakeJob } from "./desktop";
import {
  createWhisperInbox,
  createWhisperLedger,
  speechOutcome,
  whisperRoom,
  WHISPER_MAX_ATTEMPTS,
  WHISPER_RETRY_DELAYS_MS,
  type WhisperOutcome,
} from "./whisperInbox";

const job = (id: string): WhisperIntakeJob => ({
  id,
  text: `text ${id}`,
  public: false,
  ts: 1,
});
const flush = () => vi.advanceTimersByTimeAsync(0);
const LONG = WHISPER_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0) * 10;

/** Inbox whose playback ends only when the test says so. */
function rig(ledger = createWhisperLedger(), crewId = "crew-a") {
  const started: Array<{
    id: string;
    firstTry: boolean;
    mayPublish: boolean;
  }> = [];
  const ends: Array<(outcome: WhisperOutcome) => void> = [];
  const gaveUp: string[] = [];
  const inbox = createWhisperInbox({
    ledger,
    crewId,
    play: (j, { firstTry, mayPublish }) => {
      started.push({ id: j.id, firstTry, mayPublish });
      return new Promise((resolve) => ends.push(resolve));
    },
    onGiveUp: (j) => gaveUp.push(j.id),
  });
  return {
    inbox,
    ledger,
    gaveUp,
    ids: () => started.map((s) => s.id),
    started,
    end: async (outcome: WhisperOutcome) => {
      ends.shift()?.(outcome);
      await flush();
    },
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("whisper inbox", () => {
  it("acknowledges only after playback, one whisper at a time", async () => {
    const r = rig();
    const ackA = vi.fn();
    const ackB = vi.fn();
    r.inbox.receive(job("a"), ackA);
    r.inbox.receive(job("b"), ackB);
    await flush();
    expect(r.ids()).toEqual(["a"]);
    expect(ackA).not.toHaveBeenCalled();
    await r.end("played");
    expect(ackA).toHaveBeenCalledTimes(1);
    expect(ackB).not.toHaveBeenCalled();
    expect(r.ids()).toEqual(["a", "b"]);
  });

  it("leaves unplayed whispers to the next shell when it closes", async () => {
    const old = rig();
    const acks = { a: vi.fn(), b: vi.fn(), c: vi.fn() };
    old.inbox.receive(job("a"), acks.a);
    old.inbox.receive(job("b"), acks.b);
    old.inbox.receive(job("c"), acks.c);
    await flush();
    await old.end("played");
    old.inbox.close(); // b is playing, c is queued
    await old.end("cut");
    expect(old.ids()).toEqual(["a", "b"]);
    expect(acks.b).not.toHaveBeenCalled();

    const next = rig(old.ledger);
    for (const id of ["a", "b", "c"] as const) {
      next.inbox.receive(job(id), acks[id]);
    }
    await flush();
    await next.end("played");
    await next.end("played");
    expect(next.ids()).toEqual(["b", "c"]);
    expect(acks.b).toHaveBeenCalledTimes(1);
    expect(acks.c).toHaveBeenCalledTimes(1);
  });

  it("acknowledges a redelivered whisper again without playing it twice", async () => {
    const r = rig();
    const lost = vi.fn();
    const fresh = vi.fn();
    r.inbox.receive(job("a"), lost);
    await flush();
    r.inbox.receive(job("a"), fresh); // reconnect while it plays
    await r.end("played");
    expect(fresh).toHaveBeenCalledTimes(1);
    expect(lost).not.toHaveBeenCalled();
    r.inbox.receive(job("a"), fresh);
    await flush();
    expect(fresh).toHaveBeenCalledTimes(2);
    expect(r.ids()).toEqual(["a"]);
  });

  it("gives up on a whisper that never plays, without blocking others", async () => {
    const ledger = createWhisperLedger();
    const played: string[] = [];
    const gaveUp = vi.fn();
    const inbox = createWhisperInbox({
      ledger,
      crewId: "crew-a",
      play: async (j) => {
        played.push(j.id);
        if (j.id === "bad") throw new Error("no audio");
        return "played";
      },
      onGiveUp: gaveUp,
    });
    const ack = vi.fn();
    inbox.receive(job("bad"), ack);
    inbox.receive(job("good"), vi.fn());
    await flush();
    expect(played).toEqual(["bad", "good"]);
    expect(ack).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(LONG);
    expect(played.filter((id) => id === "bad")).toHaveLength(
      WHISPER_MAX_ATTEMPTS,
    );
    expect(ack).toHaveBeenCalledTimes(1);
    expect(gaveUp).toHaveBeenCalledTimes(1);
    inbox.receive(job("bad"), ack);
    await vi.advanceTimersByTimeAsync(LONG);
    expect(played.filter((id) => id === "bad")).toHaveLength(
      WHISPER_MAX_ATTEMPTS,
    );
  });

  it("counts failures across shells and stops retrying when closed", async () => {
    const first = rig();
    const ack = vi.fn();
    first.inbox.receive(job("a"), ack);
    await flush();
    await first.end("failed");
    first.inbox.close();
    await vi.advanceTimersByTimeAsync(LONG);
    expect(first.ids()).toEqual(["a"]);

    const second = rig(first.ledger);
    second.inbox.receive(job("a"), ack);
    await flush();
    expect(second.started[0]?.firstTry).toBe(false);
    for (let i = 1; i < WHISPER_MAX_ATTEMPTS; i += 1) {
      await second.end("failed");
      await vi.advanceTimersByTimeAsync(LONG);
    }
    expect(ack).toHaveBeenCalledTimes(1);
    expect(second.gaveUp).toEqual(["a"]);
  });

  it("replays a whisper stopped before it was heard, drops one cut off", async () => {
    const r = rig();
    const ack = vi.fn();
    r.inbox.receive(job("a"), ack);
    await flush();
    await r.end("unheard"); // auto-join stops speech while it is synthesized
    expect(r.ids()).toEqual(["a", "a"]);
    expect(ack).not.toHaveBeenCalled();
    await r.end("cut"); // the user stopped it
    expect(ack).toHaveBeenCalledTimes(1);
    expect(r.ids()).toEqual(["a", "a"]);
  });

  it("never lets a whisper be published in another crew", async () => {
    const a = rig();
    a.inbox.receive(job("w"), vi.fn());
    await flush();
    expect(a.started[0]?.mayPublish).toBe(true);
    a.inbox.close();
    await a.end("cut");

    const b = rig(a.ledger, "crew-b");
    b.inbox.receive(job("w"), vi.fn(), { arrivedHere: false });
    // Even a repeated live delivery does not move it to crew B.
    b.inbox.receive(job("w"), vi.fn());
    await flush();
    expect(b.started[0]?.mayPublish).toBe(false);
    b.inbox.close();
    await b.end("cut");

    const back = rig(a.ledger);
    back.inbox.receive(job("w"), vi.fn(), { arrivedHere: false });
    await flush();
    expect(back.started[0]?.mayPublish).toBe(true);
  });

  it("gives a waiting whisper to the only crew opened since the app started", async () => {
    const first = rig();
    first.inbox.receive(job("early"), vi.fn(), { arrivedHere: false });
    await flush();
    first.inbox.close();
    const again = rig(first.ledger);
    again.inbox.receive(job("later"), vi.fn(), { arrivedHere: false });
    await flush();
    expect(first.started[0].mayPublish).toBe(true);
    expect(again.started[0].mayPublish).toBe(true);
  });

  it("does not publish a waiting whisper once another crew was open", async () => {
    const a = rig();
    a.inbox.close();
    const b = rig(a.ledger, "crew-b");
    b.inbox.receive(job("gap"), vi.fn(), { arrivedHere: false });
    await flush();
    expect(b.started[0].mayPublish).toBe(false);
  });

  it("survives an acknowledgement that throws or rejects", async () => {
    const r = rig();
    r.inbox.receive(job("a"), () => Promise.reject(new Error("closed")));
    r.inbox.receive(job("b"), () => {
      throw new Error("closed");
    });
    await flush();
    await r.end("played");
    await r.end("dropped");
    r.inbox.receive(job("c"), vi.fn());
    await flush();
    expect(r.ids()).toEqual(["a", "b", "c"]);
  });
});

describe("speechOutcome", () => {
  it("tells played, failed and stopped speech apart", () => {
    expect(speechOutcome({ ok: true })).toBe("played");
    expect(speechOutcome({ ok: false, error: "x" })).toBe("failed");
    expect(speechOutcome({ ok: true, stopped: "unheard" })).toBe("unheard");
    expect(speechOutcome({ ok: true, stopped: "cut" })).toBe("cut");
  });
});

describe("whisperRoom", () => {
  const rooms = ["general", "build"];

  it("uses the room that was asked for, else the open one", () => {
    expect(whisperRoom("build", "general", rooms)).toBe("build");
    expect(whisperRoom(undefined, "general", rooms)).toBe("general");
    expect(whisperRoom(undefined, null, rooms)).toBeNull();
  });

  it("does not guess when this crew has no such room", () => {
    expect(whisperRoom("removed-room", "general", rooms)).toBeNull();
  });
});
