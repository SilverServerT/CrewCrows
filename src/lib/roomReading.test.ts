import { describe, expect, it } from "vitest";
import { onChatSaved, saveChatHistory, type ChatEntry } from "./chatHistory";
import {
  loadReadRooms,
  messagesToRead,
  needsReadingNotice,
  readChannelIds,
  readingNoticeUid,
  ROOM_READING_KEY,
  saveReadRoom,
} from "./roomReading";

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}
const entry = (over: Partial<ChatEntry> = {}): ChatEntry => ({
  id: 1,
  uid: "u1",
  text: "a farm with crows",
  from: "Maya",
  self: false,
  time: 1000,
  ...over,
});
const read = (over: Partial<ChatEntry>, now = 1000) =>
  messagesToRead([entry(over)], 1000, now);

describe("which rooms may be read", () => {
  it("is none until one is turned on, and turning off forgets it", () => {
    const s = fakeStorage();
    expect(loadReadRooms(s)).toEqual({});
    saveReadRoom("crew:build-room", 5, s);
    saveReadRoom("crew:general", 6, s);
    expect(loadReadRooms(s)).toEqual({ "crew:build-room": 5, "crew:general": 6 });
    saveReadRoom("crew:build-room", null, s);
    expect(loadReadRooms(s)).toEqual({ "crew:general": 6 });
  });

  it("knows which of them are in one crew", () => {
    const rooms = { "crew:build-room": 1, "crew:general": 2, "crew2:general": 3 };
    expect(readChannelIds(rooms, "crew")).toEqual(["build-room", "general"]);
  });

  it("is none when the setting is damaged", () => {
    for (const bad of ["{", "null", "3", '{"crew:general":true}']) {
      expect(loadReadRooms(fakeStorage({ [ROOM_READING_KEY]: bad }))).toEqual({});
    }
  });
});

describe("what may be read", () => {
  it("is who said what, from the moment it was turned on", () => {
    expect(read({})).toEqual([
      { uid: "u1", time: 1000, from: "Maya", text: "a farm with crows" },
    ]);
    expect(read({ time: 999 })).toEqual([]);
  });

  it("is never private, a notice, or without an id", () => {
    expect(read({ private: true })).toEqual([]);
    expect(read({ system: true })).toEqual([]);
    expect(read({ uid: undefined })).toEqual([]);
    expect(
      read({ uid: readingNoticeUid("1"), self: true, agent: { name: "PixelCrow" } }),
    ).toEqual([]);
  });

  it("is never what an AI said or made, also not one's own", () => {
    const image = `crew-image://local/${"a".repeat(64)}.jpg`;
    expect(read({ agent: { name: "Rook" } })).toEqual([]);
    expect(read({ self: true, agent: { name: "Rook" } })).toEqual([]);
    expect(read({ image, aiImage: {} })).toEqual([]);
    expect(read({ image })[0].image).toBe(image);
  });

  it("tells what was typed here from what others say, and who passed it on", () => {
    expect(read({ self: true })[0].here).toBe(true);
    expect(read({})[0].here).toBeUndefined();
    expect(read({ via: "Sam" })[0].via).toBe("Sam");
  });

  it("waits for a picture to be stored, but not forever", () => {
    const image = "data:image/png;base64,AAAA";
    expect(read({ image })).toEqual([]);
    const [late] = read({ image }, 40_000);
    expect(late.text).toBe("a farm with crows");
    expect(late.image).toBeUndefined();
  });
});

it("repeats the notice once it is no longer in the chat", () => {
  const notice = entry({ uid: readingNoticeUid("1"), self: true, time: 1000 });
  expect(needsReadingNotice([notice], 1000)).toBe(false);
  expect(needsReadingNotice([notice], 1001)).toBe(true);
  expect(needsReadingNotice([entry()], 1000)).toBe(true);
  // Someone else's look-alike does not count.
  expect(needsReadingNotice([{ ...notice, self: false }], 1000)).toBe(true);
});

it("tells listeners which room was saved", () => {
  const saved: string[] = [];
  const stop = onChatSaved((key) => saved.push(key));
  saveChatHistory("crew:general", [entry()], fakeStorage());
  stop();
  saveChatHistory("crew:general", [entry()], fakeStorage());
  expect(saved).toEqual(["crew:general"]);
});
