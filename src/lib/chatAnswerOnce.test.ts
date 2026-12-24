import { describe, expect, it } from "vitest";
import type { ChatEntry } from "./chatHistory";
import { loadChatHistory, saveChatHistory } from "./chatHistory";
import { addChatEntry } from "./chatStore";
import { mergeChatCatchup, selectChatSyncEntries } from "./chatSync";

/** The row one device stores for an agent answer: its own random uid. */
const answer = (uid: string, extra: Partial<ChatEntry> = {}): ChatEntry => ({
  id: 1,
  uid,
  from: "Sam",
  text: "The answer",
  time: 1000,
  self: false,
  agent: { name: "Bot", handle: "bot", model: "m" },
  ...extra,
});

const long = "x".repeat(5000);

describe("one agent answer, one row", () => {
  it("does not take the other device's copy as a second message", () => {
    const merged = mergeChatCatchup(
      [answer("mine")],
      selectChatSyncEntries([answer("theirs")]),
    );
    expect(merged.added).toBe(0);
    expect(merged.entries).toHaveLength(1);
  });

  it("knows the shortened catch-up copy of a long answer", () => {
    const merged = mergeChatCatchup(
      [answer("mine", { text: long })],
      selectChatSyncEntries([answer("theirs", { text: long })]),
    );
    expect(merged.added).toBe(0);
    expect(merged.entries[0].text).toBe(long);
  });

  it("adds no row for a live result that catch-up already brought", () => {
    const caughtUp = mergeChatCatchup(
      [],
      selectChatSyncEntries([answer("theirs")]),
    ).entries;
    expect(addChatEntry(caughtUp, answer("live", { id: 2 }))).toEqual(caughtUp);
  });

  it("completes a shortened catch-up row with the full live result", () => {
    const caughtUp = mergeChatCatchup(
      [],
      selectChatSyncEntries([answer("theirs", { text: long })]),
    ).entries;
    const next = addChatEntry(caughtUp, answer("live", { id: 2, text: long }));
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ id: caughtUp[0].id, text: long });
    expect(next[0].cut).toBeUndefined();
    // The input is left as it was.
    expect(caughtUp[0].text).toHaveLength(2000);
  });

  it("never lets a later look-alike replace the text of a live row", () => {
    const real = `${"y".repeat(2000)} real ending`;
    const rows = [answer("live", { text: real })];
    const next = addChatEntry(
      rows,
      answer("forged", { id: 2, text: `${real} and a longer forged tail` }),
    );
    expect(next[0].text).toBe(real);
  });

  it("still shows the real answer when a look-alike came first", () => {
    const start = "y".repeat(2000);
    const forged = answer("forged", { text: `${start} false ending` });
    const next = addChatEntry(
      [forged],
      answer("live", { id: 2, text: `${start} real ending` }),
    );
    expect(next.map((e) => e.text.slice(2000))).toEqual([
      " false ending",
      " real ending",
    ]);
  });

  it("still knows the answer after a restart", () => {
    const stored: Record<string, string> = {};
    const storage = {
      getItem: (k: string) => stored[k] ?? null,
      setItem: (k: string, v: string) => void (stored[k] = v),
      removeItem: () => {},
    };
    saveChatHistory("c:r", [answer("mine")], storage);
    const merged = mergeChatCatchup(
      loadChatHistory("c:r", storage),
      selectChatSyncEntries([answer("theirs")]),
    );
    expect(merged.added).toBe(0);
  });

  it.each<[string, Partial<ChatEntry>]>([
    ["another text", { text: "Another answer" }],
    ["another time", { time: 1001 }],
    ["another owner", { from: "Kim" }],
    ["another agent", { agent: { name: "Other" } }],
    ["a person, not an agent", { agent: undefined }],
  ])("keeps a message with %s", (_name, extra) => {
    const other = answer("theirs", extra);
    const merged = mergeChatCatchup(
      [answer("mine")],
      selectChatSyncEntries([other]),
    );
    expect(merged.entries).toHaveLength(2);
    expect(addChatEntry([answer("mine")], { ...other, id: 2 })).toHaveLength(2);
  });

  it("does not let a chosen uid hide somebody else's answer", () => {
    // A peer posts first under the uid another device will use.
    const forged = answer("theirs", { from: "Mallory", text: "nothing to see" });
    const first = mergeChatCatchup([], selectChatSyncEntries([forged])).entries;
    const next = addChatEntry(first, answer("theirs", { id: 2 }));
    expect(next.map((e) => e.text)).toEqual(["nothing to see", "The answer"]);
  });

  it("keeps two equal lines of a person", () => {
    const line = answer("a", { agent: undefined });
    expect(addChatEntry([line], { ...line, id: 2, uid: "b" })).toHaveLength(2);
  });
});
