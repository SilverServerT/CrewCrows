import { describe, expect, it } from "vitest";
import {
  CHAT_UID_RE,
  type ChatEntry,
} from "./chatHistory";
import {
  CHAT_SYNC_MAX_ENTRIES,
  CHAT_SYNC_MAX_PAYLOAD_CHARS,
  CHAT_SYNC_MAX_TEXT,
  CHAT_SYNC_REQUEST_ID_RE,
  buildChatSyncReply,
  buildChatSyncRequest,
  chatEntryKey,
  mergeChatCatchup,
  newChatUid,
  parseCrewChatSync,
  selectChatSyncEntries,
  type CrewChatSyncEntry,
} from "./chatSync";

const entry = (
  id: number,
  text = `m${id}`,
  extra: Partial<ChatEntry> = {},
): ChatEntry => ({
  id,
  text,
  from: "Tester",
  self: true,
  time: 1000 + id,
  ...extra,
});

describe("newChatUid", () => {
  it("returns unique safe-charset ids within bounds", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 100; i += 1) {
      const uid = newChatUid();
      expect(uid.length).toBeGreaterThanOrEqual(1);
      expect(uid.length).toBeLessThanOrEqual(96);
      expect(CHAT_UID_RE.test(uid)).toBe(true);
      ids.add(uid);
    }
    expect(ids.size).toBe(100);
  });
});

describe("chatEntryKey", () => {
  it("uses a stable uid key when uid is valid", () => {
    expect(
      chatEntryKey({
        uid: "u-1",
        from: "A",
        time: 1,
        text: "hi",
      }),
    ).toBe("uid:u-1");
  });

  it("falls back deterministically for legacy entries ignoring local-only fields", () => {
    const a = chatEntryKey({
      from: "Alice",
      time: 123,
      text: "hello",
      agent: { name: "Bot", handle: "@bot", model: "m1" },
    });
    const b = chatEntryKey({
      from: "Alice",
      time: 123,
      text: "hello",
      agent: { name: "Bot", handle: "@bot", model: "m1" },
    });
    expect(a).toBe(b);
    expect(a.startsWith("legacy:")).toBe(true);
    // Invalid uid falls back too.
    expect(
      chatEntryKey({
        uid: "bad uid",
        from: "Alice",
        time: 123,
        text: "hello",
      }).startsWith("legacy:"),
    ).toBe(true);
    // Stable-field changes alter the key.
    expect(
      chatEntryKey({
        from: "Bob",
        time: 123,
        text: "hello",
        agent: { name: "Bot", handle: "@bot", model: "m1" },
      }),
    ).not.toBe(a);
    expect(
      chatEntryKey({
        from: "Alice",
        time: 124,
        text: "hello",
        agent: { name: "Bot", handle: "@bot", model: "m1" },
      }),
    ).not.toBe(a);
    expect(
      chatEntryKey({
        from: "Alice",
        time: 123,
        text: "hello!",
        agent: { name: "Bot", handle: "@bot", model: "m1" },
      }),
    ).not.toBe(a);
    expect(
      chatEntryKey({
        from: "Alice",
        time: 123,
        text: "hello",
        agent: { name: "Bot", handle: "@other", model: "m1" },
      }),
    ).not.toBe(a);
  });
});

describe("chat sync request envelope", () => {
  it("builds and parses round-trip directly and wrapped", () => {
    const built = buildChatSyncRequest({
      from: "Peer2",
      channelId: "general",
      requestId: "req-1",
      ts: 99,
    });
    expect(built).toEqual({
      v: 1,
      kind: "request",
      from: "Peer2",
      channelId: "general",
      requestId: "req-1",
      ts: 99,
    });
    expect(parseCrewChatSync(built)).toEqual(built);
    expect(
      parseCrewChatSync({ dataReceived: { crewChatSync: built } }),
    ).toEqual(built);
    expect(
      parseCrewChatSync({ sendData: { crewChatSync: built } }),
    ).toEqual(built);
    expect(parseCrewChatSync({ crewChatSync: built })).toEqual(built);
  });

  it("generates a valid requestId and ts when omitted", () => {
    const built = buildChatSyncRequest({ from: "Peer2", channelId: "general" });
    expect(built).not.toBeNull();
    expect(CHAT_SYNC_REQUEST_ID_RE.test(built!.requestId)).toBe(true);
    expect(built!.ts).toBeGreaterThan(0);
  });

  it("rejects invalid inputs", () => {
    expect(buildChatSyncRequest({ from: "", channelId: "general" })).toBeNull();
    expect(
      buildChatSyncRequest({ from: "x".repeat(81), channelId: "general" }),
    ).toBeNull();
    expect(buildChatSyncRequest({ from: "A", channelId: "" })).toBeNull();
    expect(
      buildChatSyncRequest({ from: "A", channelId: "x".repeat(129) }),
    ).toBeNull();
    expect(
      buildChatSyncRequest({ from: "A", channelId: "g", requestId: "bad id" }),
    ).toBeNull();
    expect(
      buildChatSyncRequest({
        from: "A",
        channelId: "g",
        requestId: "x".repeat(65),
      }),
    ).toBeNull();
    for (const ts of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        buildChatSyncRequest({ from: "A", channelId: "g", ts }),
      ).toBeNull();
    }
    expect(buildChatSyncRequest(null as never)).toBeNull();
  });
});

describe("chat sync reply envelope", () => {
  it("builds and parses round-trip, including empty entries", () => {
    const entries: CrewChatSyncEntry[] = [
      {
        uid: "u-1",
        from: "Peer2",
        time: 10,
        text: "one",
        agent: { name: "Bot", handle: "@bot", model: "m1" },
      },
      { from: "Peer2", time: 20, text: "two" },
    ];
    const built = buildChatSyncReply({
      from: "Peer2",
      channelId: "general",
      requestId: "req-1",
      ts: 99,
      entries,
    });
    expect(built).toEqual({
      v: 1,
      kind: "reply",
      from: "Peer2",
      channelId: "general",
      requestId: "req-1",
      ts: 99,
      entries,
    });
    expect(parseCrewChatSync(built)).toEqual(built);

    const empty = buildChatSyncReply({
      from: "Peer2",
      channelId: "general",
      requestId: "req-2",
      ts: 100,
      entries: [],
    });
    expect(empty).toEqual({
      v: 1,
      kind: "reply",
      from: "Peer2",
      channelId: "general",
      requestId: "req-2",
      ts: 100,
      entries: [],
    });
    expect(parseCrewChatSync(empty)).toEqual(empty);
  });

  it("rejects missing/invalid fields and requires entries on reply", () => {
    const base = {
      v: 1,
      kind: "reply",
      from: "Peer2",
      channelId: "general",
      requestId: "req-1",
      ts: 99,
      entries: [],
    };
    expect(parseCrewChatSync({ ...base, v: 2 })).toBeNull();
    expect(parseCrewChatSync({ ...base, kind: "wrong" })).toBeNull();
    expect(parseCrewChatSync({ ...base, from: "" })).toBeNull();
    expect(parseCrewChatSync({ ...base, channelId: "" })).toBeNull();
    expect(parseCrewChatSync({ ...base, channelId: "x".repeat(129) })).toBeNull();
    expect(parseCrewChatSync({ ...base, requestId: "bad id!" })).toBeNull();
    expect(parseCrewChatSync({ ...base, requestId: "x".repeat(65) })).toBeNull();
    expect(parseCrewChatSync({ ...base, ts: 0 })).toBeNull();
    expect(parseCrewChatSync({ ...base, ts: Number.NaN })).toBeNull();
    const { entries: _entries, ...noEntries } = base;
    expect(parseCrewChatSync(noEntries)).toBeNull();
    expect(parseCrewChatSync({ ...base, entries: "junk" })).toBeNull();
    expect(parseCrewChatSync(null)).toBeNull();
    expect(parseCrewChatSync("junk")).toBeNull();
    expect(parseCrewChatSync([])).toBeNull();
    expect(
      buildChatSyncReply({
        from: "Peer2",
        channelId: "general",
        requestId: "req-1",
        entries: undefined as never,
      }),
    ).toBeNull();
    expect(
      buildChatSyncReply({
        from: "Peer2",
        channelId: "general",
        requestId: "bad id!",
        entries: [],
      }),
    ).toBeNull();
  });

  it("drops invalid entries and caps count/text/payload on parse", () => {
    const raw = {
      v: 1,
      kind: "reply",
      from: "Peer2",
      channelId: "general",
      requestId: "req-1",
      ts: 99,
      entries: [
        { from: "Peer2", time: 1, text: "ok" },
        { from: "Peer2", time: 0, text: "bad time" },
        { from: "", time: 2, text: "bad from" },
        { from: "Peer2", time: 3, text: "   " },
        "junk",
        { from: "Peer2", time: 4, text: "x".repeat(3000) },
        { from: "Peer2", time: 5, text: "with image", image: "data:image/x" },
        {
          from: "Peer2",
          time: 6,
          text: "bad agent",
          agent: { name: "" },
        },
      ],
    };
    const parsed = parseCrewChatSync(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.entries).toEqual([
      { from: "Peer2", time: 1, text: "ok" },
      { from: "Peer2", time: 4, text: "x".repeat(CHAT_SYNC_MAX_TEXT) },
      { from: "Peer2", time: 5, text: "with image" },
      { from: "Peer2", time: 6, text: "bad agent" },
    ]);

    const many = Array.from({ length: 80 }, (_, i) => ({
      from: "Peer2",
      time: i + 1,
      text: `m${i + 1}`,
    }));
    const capped = parseCrewChatSync({ ...raw, entries: many });
    expect(capped!.entries).toHaveLength(CHAT_SYNC_MAX_ENTRIES);
    expect(capped!.entries![0]?.text).toBe("m41");
    expect(capped!.entries!.at(-1)?.text).toBe("m80");

    const big = Array.from({ length: 30 }, (_, i) => ({
      from: "Peer2",
      time: i + 1,
      text: "z".repeat(CHAT_SYNC_MAX_TEXT),
    }));
    const payloadCapped = parseCrewChatSync({ ...raw, entries: big });
    const totalChars = payloadCapped!.entries!.reduce(
      (n, e) => n + e.text.length + e.from.length,
      0,
    );
    expect(totalChars).toBeLessThanOrEqual(CHAT_SYNC_MAX_PAYLOAD_CHARS);
    expect(payloadCapped!.entries!.length).toBeLessThan(30);
    expect(payloadCapped!.entries!.at(-1)?.time).toBe(30);
  });
});

describe("selectChatSyncEntries", () => {
  it("skips system/image/hotBuild/empty entries and preserves metadata", () => {
    const selected = selectChatSyncEntries([
      entry(1, "", { uid: "u-empty" }),
      entry(2, "   "),
      entry(3, "system line", { system: true }),
      entry(8, "@ollama models", { private: true }),
      entry(4, "", { image: "data:image/jpeg;base64,AAAA", imageName: "x.jpg" }),
      entry(5, "", { image: `crew-image://local/${"a".repeat(64)}.png` }),
      entry(6, "build", {
        hotBuild: {
          kind: "hotload",
          buildId: "b1",
          title: "Build",
          by: "Tester",
        } as never,
      }),
      entry(7, "hello", {
        uid: "u-7",
        from: "  Alice  ",
        agent: { name: "Bot", handle: "@bot", model: "m1" },
      }),
      entry(8, "plain", { from: "Bob" }),
    ]);
    expect(selected).toEqual([
      {
        uid: "u-7",
        from: "Alice",
        time: 1007,
        text: "hello",
        agent: { name: "Bot", handle: "@bot", model: "m1" },
      },
      { from: "Bob", time: 1008, text: "plain" },
    ]);
  });

  it("keeps latest entries, truncates text and drops oldest under payload cap", () => {
    const entries = Array.from({ length: 50 }, (_, i) =>
      entry(i + 1, `m${i + 1}`, { from: "P" }),
    );
    const latest = selectChatSyncEntries(entries);
    expect(latest).toHaveLength(CHAT_SYNC_MAX_ENTRIES);
    expect(latest[0]?.text).toBe("m11");
    expect(latest.at(-1)?.text).toBe("m50");

    const truncated = selectChatSyncEntries(
      [entry(1, "a".repeat(2500))],
      { maxText: 10 },
    );
    expect(truncated[0]?.text).toBe("a".repeat(10));

    const capped = selectChatSyncEntries(
      [
        entry(1, "aaaaa", { from: "P" }),
        entry(2, "bbbbb", { from: "P" }),
        entry(3, "ccccc", { from: "P" }),
        entry(4, "ddddd", { from: "P" }),
      ],
      { maxPayloadChars: 24 },
    );
    // Each entry costs text 5 + from 1 = 6 chars; latest 4 -> drop oldest to 4? 4*6=24.
    expect(capped.map((e) => e.text)).toEqual(["aaaaa", "bbbbb", "ccccc", "ddddd"]);
    const cappedTight = selectChatSyncEntries(
      [
        entry(1, "aaaaa", { from: "P" }),
        entry(2, "bbbbb", { from: "P" }),
        entry(3, "ccccc", { from: "P" }),
        entry(4, "ddddd", { from: "P" }),
      ],
      { maxPayloadChars: 17 },
    );
    expect(cappedTight.map((e) => e.text)).toEqual(["ccccc", "ddddd"]);

    expect(selectChatSyncEntries(null as never)).toEqual([]);
  });
});

describe("mergeChatCatchup from someone's copy", () => {
  const incoming = [
    { from: "Me", time: 100, text: "I never said this", uid: "u-1" },
    { from: "Bella", time: 101, text: "my own words", uid: "u-2" },
  ];

  it("says whose copy a message came from, unless it is their own", () => {
    const { entries } = mergeChatCatchup([], incoming, { via: "Bella" });
    expect(entries.map((e) => e.via)).toEqual(["Bella", undefined]);
  });

  it("does not mark or change a message that was already here", () => {
    const own = entry(1, "I never said this", { self: true, time: 100, from: "Me", uid: "u-1" });
    const { entries } = mergeChatCatchup([own], incoming, { via: "Bella" });
    expect(entries[0]).toEqual(own);
  });

  it("does not pass the mark on to others", () => {
    const { entries } = mergeChatCatchup([], incoming, { via: "Bella" });
    expect(JSON.stringify(selectChatSyncEntries(entries))).not.toContain("via");
  });
});

describe("mergeChatCatchup", () => {
  const localEntries = (): ChatEntry[] => [
    entry(5, "local-a", { self: true, time: 200, from: "Me" }),
    entry(9, "local-b", { self: false, time: 300, from: "Bob", uid: "u-local" }),
  ];

  it("adds new entries with ids, self false, sanitized fields and chronological sort", () => {
    const local = localEntries();
    const result = mergeChatCatchup(local, [
      {
        uid: "u-c",
        from: " Carol ",
        time: 400,
        text: "newer",
        agent: { name: "Bot", handle: "@bot" },
      },
      {
        from: "Dan",
        time: 100,
        text: "older",
        self: true,
        image: "data:image/jpeg;base64,AAAA",
        system: true,
      } as unknown as CrewChatSyncEntry,
    ]);
    expect(result.added).toBe(2);
    expect(result.entries.map((e) => e.text)).toEqual([
      "older",
      "local-a",
      "local-b",
      "newer",
    ]);
    const addedOlder = result.entries.find((e) => e.text === "older")!;
    expect(addedOlder).toMatchObject({
      id: 11,
      text: "older",
      from: "Dan",
      self: false,
      time: 100,
    });
    expect(addedOlder.uid).toBeUndefined();
    expect(addedOlder.image).toBeUndefined();
    expect(addedOlder.system).toBeUndefined();
    const addedNewer = result.entries.find((e) => e.text === "newer")!;
    expect(addedNewer).toMatchObject({
      id: 10,
      uid: "u-c",
      from: "Carol",
      self: false,
      time: 400,
      agent: { name: "Bot", handle: "@bot" },
    });
    // Local entries are preserved.
    expect(result.entries.find((e) => e.id === 5)).toEqual(local[0]);
    expect(result.entries.find((e) => e.id === 9)).toEqual(local[1]);
  });

  it("dedupes by uid/legacy key, local wins, and incoming duplicates collapse", () => {
    const local = localEntries();
    const legacyIncoming: CrewChatSyncEntry = {
      from: "Me",
      time: 200,
      text: "local-a",
    };
    const result = mergeChatCatchup(local, [
      {
        uid: "u-local",
        from: "Mallory",
        time: 300,
        text: "overwrite attempt",
      },
      legacyIncoming,
      {
        uid: "u-new",
        from: "Carol",
        time: 500,
        text: "first",
      },
      {
        uid: "u-new",
        from: "Carol",
        time: 500,
        text: "second duplicate",
      },
    ]);
    expect(result.added).toBe(1);
    expect(result.entries.find((e) => e.uid === "u-local")?.text).toBe(
      "local-b",
    );
    expect(result.entries.find((e) => e.text === "overwrite attempt")).toBeUndefined();
    expect(result.entries.filter((e) => e.uid === "u-new")).toHaveLength(1);
    expect(result.entries.find((e) => e.uid === "u-new")?.text).toBe("first");
  });

  it("caps to latest max entries, counts retained additions, and handles invalid input", () => {
    const local = [
      entry(1, "l1", { time: 10 }),
      entry(2, "l2", { time: 20 }),
      entry(3, "l3", { time: 30 }),
    ];
    const result = mergeChatCatchup(
      local,
      [
        { uid: "u-old", from: "X", time: 5, text: "too old to survive" },
        { uid: "u-new", from: "X", time: 40, text: "newest" },
      ],
      { max: 3 },
    );
    expect(result.entries.map((e) => e.text)).toEqual(["l2", "l3", "newest"]);
    expect(result.added).toBe(1);

    const invalid = mergeChatCatchup(
      local,
      [
        { from: "X", time: 0, text: "bad time" },
        { from: "", time: 5, text: "bad from" },
        { from: "X", time: 5, text: "   " },
        null as never,
      ],
      { max: 100 },
    );
    expect(invalid.added).toBe(0);
    expect(invalid.entries.map((e) => e.text)).toEqual(["l1", "l2", "l3"]);

    expect(
      mergeChatCatchup(null as never, null as never),
    ).toEqual({ entries: [], added: 0 });

    // Oversized text is capped, and same-time ties sort deterministically by key.
    const tieA: CrewChatSyncEntry = {
      uid: "u-b",
      from: "X",
      time: 10,
      text: "t".repeat(3000),
    };
    const tieB: CrewChatSyncEntry = {
      uid: "u-a",
      from: "X",
      time: 10,
      text: "same",
    };
    const tied = mergeChatCatchup([], [tieA, tieB]);
    expect(tied.added).toBe(2);
    expect(tied.entries.map((e) => e.uid)).toEqual(["u-a", "u-b"]);
    expect(tied.entries.find((e) => e.uid === "u-b")?.text).toHaveLength(
      CHAT_SYNC_MAX_TEXT,
    );
  });
});
