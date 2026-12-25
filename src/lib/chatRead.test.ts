import { describe, expect, it } from "vitest";
import type { ChatEntry } from "./chatHistory";
import {
  CHAT_READ_KEY,
  computeUnreadByChannel,
  getLastReadAt,
  isMentioned,
  loadChatReadState,
  markChannelRead,
  sanitizeChatReadState,
  saveChatReadState,
  sumUnread,
  unreadInfoForEntries,
  type ChatReadStorage,
} from "./chatRead";

function fakeStorage(): ChatReadStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

function entry(
  id: number,
  text: string,
  extra: Partial<ChatEntry> = {},
): ChatEntry {
  return {
    id,
    text,
    from: "Peer",
    self: false,
    time: 1000 + id,
    ...extra,
  };
}

describe("chat read state persistence", () => {
  it("round-trips per crew/channel", () => {
    const storage = fakeStorage();
    const state = {
      "crew-a": { general: 1000, voice: 2000 },
      "crew-b": { afk: 3000 },
    };
    saveChatReadState(state, storage);
    expect(loadChatReadState(storage)).toEqual(state);
    expect(storage.map.has(CHAT_READ_KEY)).toBe(true);
  });

  it("drops invalid shapes/timestamps and prototype-pollution keys", () => {
    expect(sanitizeChatReadState(null)).toEqual({});
    expect(sanitizeChatReadState([])).toEqual({});
    expect(sanitizeChatReadState("junk")).toEqual({});
    expect(
      sanitizeChatReadState({
        crewA: {
          general: 1200.9,
          bad: -5,
          zero: 0,
          text: "nope",
          empty: "",
        },
        crewBad: "not-object",
        crewArr: [1, 2],
        ["__proto__"]: { polluted: 5 },
        "": { general: 55 },
      }),
    ).toEqual({ crewA: { general: 1200 } });
  });

  it("fails soft on corrupt JSON (load) and throwing storage (save)", () => {
    const storage = fakeStorage();
    storage.map.set(CHAT_READ_KEY, "{not json");
    expect(loadChatReadState(storage)).toEqual({});

    const throwing: ChatReadStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(loadChatReadState(throwing)).toEqual({});
    expect(() =>
      saveChatReadState({ c: { ch: 10 } }, throwing),
    ).not.toThrow();
    expect(loadChatReadState(null)).toEqual({});
    expect(() => saveChatReadState({ c: { ch: 10 } }, null)).not.toThrow();
  });
});

describe("markChannelRead", () => {
  it("advances monotonically and preserves other crews/channels", () => {
    const s0 = {};
    const s1 = markChannelRead(s0, "crew-a", "general", 1000);
    expect(getLastReadAt(s1, "crew-a", "general")).toBe(1000);
    // Older timestamp is a no-op returning the identical object.
    expect(markChannelRead(s1, "crew-a", "general", 500)).toBe(s1);
    // Equal timestamp is also a no-op.
    expect(markChannelRead(s1, "crew-a", "general", 1000)).toBe(s1);
    const s2 = markChannelRead(s1, "crew-a", "general", 2000);
    expect(getLastReadAt(s2, "crew-a", "general")).toBe(2000);
    const s3 = markChannelRead(s2, "crew-a", "voice", 1500);
    expect(getLastReadAt(s3, "crew-a", "voice")).toBe(1500);
    expect(getLastReadAt(s3, "crew-a", "general")).toBe(2000);
    expect(getLastReadAt(s3, "crew-b", "general")).toBe(0);
    // Input state was not mutated.
    expect(getLastReadAt(s1, "crew-a", "general")).toBe(1000);
  });

  it("ignores unsafe keys and non-positive timestamps", () => {
    const s = {};
    expect(markChannelRead(s, "__proto__", "general", 10)).toBe(s);
    expect(markChannelRead(s, "crew", "constructor", 10)).toBe(s);
    expect(markChannelRead(s, "crew", "general", 0)).toBe(s);
    expect(markChannelRead(s, "crew", "general", Number.NaN)).toBe(s);
  });
});

describe("mention detection", () => {
  it("matches @displayName case-insensitively with token boundaries", () => {
    expect(isMentioned("hey @Alex can you look?", "Alex")).toBe(true);
    expect(isMentioned("@alex", "Alex")).toBe(true);
    expect(isMentioned("ping @ALEX!", "Alex")).toBe(true);
    expect(isMentioned("email me at a@Alex", "Alex")).toBe(false);
    expect(isMentioned("hello @Alexa", "Alex")).toBe(false);
    expect(isMentioned("hello @Alex_2", "Alex")).toBe(false);
    expect(isMentioned("no mention here", "Alex")).toBe(false);
    expect(isMentioned("@Alex", "")).toBe(false);
    expect(isMentioned("@", "Alex")).toBe(false);
    expect(isMentioned("@Alex (dev) hi", "Alex (dev)")).toBe(true);
    expect(isMentioned("@Alexa (dev) hi", "Alex (dev)")).toBe(false);
    expect(isMentioned("hi @Ann+Bob", "Ann+Bob")).toBe(true);
  });
});

describe("unread counting", () => {
  it("counts what the owner's own AIs post", () => {
    const own = { self: true, from: "Alex" };
    const entries = [
      entry(1, "typed", { time: 3000, ...own }),
      entry(2, "said", { time: 3001, ...own, agent: { name: "Claude Crow" } }),
      entry(3, "", { time: 3002, ...own, aiImage: { connection: "Claude Crow" } }),
    ];
    expect(unreadInfoForEntries(entries, 2000, "Alex").count).toBe(2);
  });

  it("counts non-self non-system entries newer than lastReadAt", () => {
    const entries = [
      entry(1, "old", { time: 1000 }),
      entry(2, "read", { time: 2000 }),
      entry(3, "new @Alex", { time: 3001 }),
      entry(4, "self", { time: 3002, self: true }),
      entry(5, "joined", { time: 3003, system: true, from: "Crew" }),
      entry(6, "my own caught up", { time: 3004, from: "Alex", self: false }),
      entry(7, "new two", { time: 3005 }),
    ];
    expect(unreadInfoForEntries(entries, 2000, "Alex")).toEqual({
      count: 2,
      mentions: 1,
    });
    expect(unreadInfoForEntries(entries, 3005, "Alex")).toEqual({
      count: 0,
      mentions: 0,
    });
    expect(unreadInfoForEntries(entries, 0, "Alex")).toEqual({
      count: 4,
      mentions: 1,
    });
    expect(unreadInfoForEntries([], 0, "Alex")).toEqual({
      count: 0,
      mentions: 0,
    });
  });

  it("computes per-channel unread maps and aggregates crew totals", () => {
    const histories = {
      general: [entry(1, "@Alex hello", { time: 50 })],
      voice: [
        entry(2, "plain", { time: 60 }),
        entry(3, "@alex again", { time: 70 }),
      ],
      afk: [entry(4, "read", { time: 10 })],
    };
    const unread = computeUnreadByChannel(
      histories,
      { general: 40, voice: 55, afk: 100 },
      "Alex",
    );
    expect(unread).toEqual({
      general: { count: 1, mentions: 1 },
      voice: { count: 2, mentions: 1 },
      afk: { count: 0, mentions: 0 },
    });
    expect(sumUnread(unread)).toEqual({ count: 3, mentions: 2 });
    expect(sumUnread(undefined)).toEqual({ count: 0, mentions: 0 });
  });
});
