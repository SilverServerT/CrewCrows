import { describe, expect, it } from "vitest";
import { withAgentStatus, withPeerAnnouncement, type PeerSharedAnnouncements } from "./agentPresence";
import type { CrewAgentStatus } from "./agentStatus";
import { CHAT_LIMIT, createChatLimits, createRateLimit, MAX_NAMED_ENTRIES, withNewest } from "./peerLimits";

describe("createRateLimit", () => {
  it("allows a number per period, for each key apart", () => {
    let time = 0;
    const may = createRateLimit({ max: 2, perMs: 100 }, () => time);
    expect([may("a"), may("a"), may("a"), may("b")]).toEqual([true, true, false, true]);
    time = 99;
    expect(may("a")).toBe(false);
    time = 100;
    expect(may("a")).toBe(true);
  });

  it("is not stuck when the clock is set back", () => {
    let time = 1_000_000;
    const may = createRateLimit({ max: 1, perMs: 100 }, () => time);
    expect(may("a")).toBe(true);
    time = 5;
    expect(may("a")).toBe(true);
  });
});

describe("chat of one member", () => {
  it("stops when it floods, without touching others", () => {
    const { mayShow, mayNotify } = createChatLimits(() => 1000);
    const flood = Array.from({ length: 200 }, () => mayShow({ from: "Sam", sender: "u1" }));
    expect(flood.filter(Boolean).length).toBe(CHAT_LIMIT.max);
    expect(mayShow({ from: "Sam", sender: "u2" })).toBe(true);
    const pictures = Array.from({ length: 50 }, () => mayShow({ from: "Kim", sender: "u3", image: "x" }));
    expect(pictures.filter(Boolean).length).toBe(30);
    expect(Array.from({ length: 9 }, () => mayNotify("u1")).filter(Boolean).length).toBe(3);
  });
});

describe("withNewest", () => {
  it("drops the oldest for a new entry and keeps a known one in place", () => {
    const start = { a: 1, b: 2, c: 3 };
    expect(withNewest(start, "d", 4, 3)).toEqual({ b: 2, c: 3, d: 4 });
    expect(Object.entries(withNewest(start, "a", 9, 3))[0]).toEqual(["a", 9]);
    expect(start).toEqual({ a: 1, b: 2, c: 3 });
  });
});

describe("lists by name", () => {
  it("do not grow with every new name", () => {
    let announced: PeerSharedAnnouncements = {};
    let busy: Record<string, CrewAgentStatus> = {};
    for (let i = 0; i < MAX_NAMED_ENTRIES + 20; i += 1) {
      const status = { from: `P${i}`, ts: Date.now() } as const;
      announced = withPeerAnnouncement(announced, { ...status, kind: "thinking", detail: `shared:Bot${i}` });
      busy = withAgentStatus(busy, { ...status, kind: "working", detail: "" });
    }
    expect(Object.keys(announced).length).toBe(MAX_NAMED_ENTRIES);
    expect(Object.keys(busy).length).toBe(MAX_NAMED_ENTRIES);
    expect(Object.values(busy).at(-1)?.from).toBe(`P${MAX_NAMED_ENTRIES + 19}`);
  });
});
