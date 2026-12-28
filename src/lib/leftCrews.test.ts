import { describe, expect, it } from "vitest";
import type { Crew } from "./crews";
import {
  deleteCrewData,
  LEFT_CREWS_KEY,
  rememberLeftCrew,
  withOldId,
} from "./leftCrews";

function fakeStorage(initial: Record<string, unknown> = {}) {
  const map = new Map(
    Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]),
  );
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    all: () => [...map.entries()].map(([k, v]) => k + v).join("\n"),
  };
}

const crew = (over: Partial<Crew> = {}): Crew => ({
  id: "crew-old",
  name: "Nest",
  room: "room-1",
  password: "made-up",
  channels: [],
  customChannels: [],
  ...over,
});

describe("joining a crew again", () => {
  it("gets its old id back, so its chats return", () => {
    const s = fakeStorage();
    rememberLeftCrew(crew(), s);
    expect(withOldId(crew({ id: "crew-new" }), [], s).id).toBe("crew-old");
  });

  it.each([
    ["another password", { password: "other" }, []],
    ["another room", { room: "room-2" }, []],
    ["an id that is in use", {}, ["crew-old"]],
  ])("keeps the new id with %s", (_name, over, taken) => {
    const s = fakeStorage();
    rememberLeftCrew(crew(), s);
    expect(withOldId(crew({ id: "crew-new", ...over }), taken, s).id).toBe("crew-new");
  });

  it("survives damaged storage", () => {
    const s = fakeStorage({ [LEFT_CREWS_KEY]: [null, { id: 1 }, "x"] });
    expect(withOldId(crew(), [], s)).toEqual(crew());
  });
});

describe("deleteCrewData", () => {
  it("removes everything of this crew and nothing of another", () => {
    const perRoom = { "crew-old:general": ["gone"], "crew-old2:general": ["stays"] };
    const perCrew = { "crew-old": { a: 1 }, "crew-old2": { a: 2 } };
    const s = fakeStorage({
      "crew.chatHistory.v1": perRoom,
      "crew.buildroom.access.v1": perRoom,
      "crew.knowledge.approvals.v1": perRoom,
      "crew.projectJoinSkip.v1": perRoom,
      "crew.keptProjects.v1": perRoom,
      "crew.chatRead.v1": perCrew,
      "crew.lastChannel.v1": perCrew,
      "crew.onboarding.v1": perCrew,
      "crew.roomReading.v1": perRoom,
    });
    rememberLeftCrew(crew(), s);
    deleteCrewData("crew-old", s);
    expect(s.all()).not.toMatch(/crew-old\b|made-up/);
    expect(s.all().match(/crew-old2/g)).toHaveLength(9);
  });
});
