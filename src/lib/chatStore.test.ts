import { describe, expect, it } from "vitest";
import { MAX_STORED_PER_CHANNEL, type ChatEntry } from "./chatHistory";
import {
  appendCapped,
  computeUnreadByCrew,
  dropExpired,
  dropOldest,
  hasRecentSyncRequest,
  patchEntry,
  setEntryImage,
  storedImageRefs,
  upgradeEntryUid,
} from "./chatStore";

const entry = (id: number, extra: Partial<ChatEntry> = {}): ChatEntry => ({
  id,
  uid: `u${id}`,
  from: "Ada",
  self: false,
  text: `m${id}`,
  time: id,
  ...extra,
});
const list = (n: number) => Array.from({ length: n }, (_, i) => entry(i + 1));

describe("appendCapped", () => {
  it("appends to a new array without touching the input", () => {
    const before = list(2);
    const next = appendCapped(before, entry(3));
    expect(next.map((e) => e.id)).toEqual([1, 2, 3]);
    expect(before).toHaveLength(2);
  });

  it("keeps the cap by dropping the oldest", () => {
    const next = appendCapped(list(MAX_STORED_PER_CHANNEL), entry(999));
    expect(next).toHaveLength(MAX_STORED_PER_CHANNEL);
    expect(next[0].id).toBe(2);
    expect(next.at(-1)?.id).toBe(999);
  });
});

describe("setEntryImage", () => {
  it("sets the image on the matching entry only", () => {
    const before = list(2);
    const next = setEntryImage(before, 2, "crew-image://a");
    expect(next?.map((e) => e.image)).toEqual([undefined, "crew-image://a"]);
    expect(next?.[0]).toBe(before[0]);
    expect(before[1].image).toBeUndefined();
  });

  it("reports a missing entry so the caller can add it", () => {
    expect(setEntryImage(list(2), 9, "crew-image://a")).toBeNull();
    expect(setEntryImage([], 1, "crew-image://a")).toBeNull();
  });
});

describe("patchEntry", () => {
  it("merges the patch into the matching entry", () => {
    const next = patchEntry(list(2), 1, { text: "new" });
    expect(next.map((e) => e.text)).toEqual(["new", "m2"]);
  });

  it("returns the same array when nothing matches", () => {
    const before = list(2);
    expect(patchEntry(before, 9, { text: "new" })).toBe(before);
  });
});

describe("upgradeEntryUid", () => {
  it("replaces the uid of the matching entry", () => {
    const next = upgradeEntryUid(list(2), 2, "real");
    expect(next.map((e) => e.uid)).toEqual(["u1", "real"]);
  });

  it("returns the same array when already set or missing", () => {
    const before = list(2);
    expect(upgradeEntryUid(before, 2, "u2")).toBe(before);
    expect(upgradeEntryUid(before, 9, "real")).toBe(before);
  });
});

describe("storedImageRefs", () => {
  it("lists stored refs from every history, not inline images", () => {
    expect(
      storedImageRefs({
        "a:1": [entry(1, { image: "crew-image://x" }), entry(2)],
        "b:2": [entry(3, { image: "data:image/png;base64,AA" })],
      }),
    ).toEqual(["crew-image://x"]);
  });
});

describe("computeUnreadByCrew", () => {
  const history = {
    "a:one": [entry(1, { from: "Bo", time: 10 })],
    "a:two": [entry(2, { from: "Bo", time: 10, text: "hi @Ada" })],
    "b:x": [entry(3, { from: "Bo", time: 10 })],
    "b:y": [entry(4, { from: "Ada", time: 10 })],
  };
  const crews = [
    { id: "a", channels: [{ id: "stale" }] },
    { id: "b", channels: [{ id: "x" }], customChannels: [{ id: "y" }, { id: "x" }] },
  ];

  it("uses the live room list for the active crew, saved lists for others", () => {
    const out = computeUnreadByCrew({
      crews,
      crewId: "a",
      channels: [{ id: "one" }, { id: "two" }],
      history,
      readState: {},
      displayName: "Ada",
    });
    expect(Object.keys(out.a.channels)).not.toContain("stale");
    expect(out.a).toMatchObject({ total: 2, mentions: 1 });
    expect(out.b).toMatchObject({ total: 1, mentions: 0 });
  });

  it("includes an active crew that is not in the saved list", () => {
    const out = computeUnreadByCrew({
      crews: [],
      crewId: "a",
      channels: [{ id: "one" }],
      history,
      readState: {},
      displayName: "Ada",
    });
    expect(out.a.total).toBe(1);
  });

  it("counts nothing up to the last read time", () => {
    const out = computeUnreadByCrew({
      crews: [],
      crewId: "a",
      channels: [{ id: "one" }],
      history,
      readState: { a: { one: 10 } },
      displayName: "Ada",
    });
    expect(out.a.total).toBe(0);
  });
});

describe("chat sync bookkeeping", () => {
  const request = (channelId: string, crewId: string, ts: number) => ({
    channelId,
    crewId,
    ts,
  });

  it("drops entries older than the ttl, keeping the boundary", () => {
    const map = new Map([
      ["old", 0],
      ["edge", 50],
      ["new", 90],
    ]);
    dropExpired(map, 150, 100, (ts) => ts);
    expect([...map.keys()]).toEqual(["edge", "new"]);
  });

  it("drops the oldest inserted entries over the size cap", () => {
    const map = new Map([
      ["a", 1],
      ["b", 2],
      ["c", 3],
    ]);
    dropOldest(map, 2);
    expect([...map.keys()]).toEqual(["b", "c"]);
    dropOldest(map, 2);
    expect(map.size).toBe(2);
  });

  it("coalesces only a recent request for the same crew and channel", () => {
    const pending = new Map([["r", request("c", "a", 1000)]]);
    const ask = (channelId: string, crewId: string, now: number) =>
      hasRecentSyncRequest(pending.values(), {
        channelId,
        crewId,
        now,
        windowMs: 500,
      });
    expect(ask("c", "a", 1499)).toBe(true);
    expect(ask("c", "a", 1500)).toBe(false);
    expect(ask("d", "a", 1000)).toBe(false);
    expect(ask("c", "b", 1000)).toBe(false);
  });
});
