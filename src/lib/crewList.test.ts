import { describe, expect, it, vi } from "vitest";
import { createCrewList } from "./crewList";
import type { Crew } from "./crews";

function crew(id: string, name = id): Crew {
  return {
    id,
    name,
    room: `room-${id}`,
    password: "test-password",
    channels: [],
    customChannels: [],
  };
}

describe("createCrewList", () => {
  it("keeps every update when several land before a render", () => {
    const publish = vi.fn();
    const list = createCrewList(publish);
    list.replace([crew("a"), crew("b")]);
    const { update } = list;
    update(crew("a", "A2"));
    update(crew("b", "B2"));
    expect(list.current().map((c) => c.name)).toEqual(["A2", "B2"]);
    expect(publish).toHaveBeenLastCalledWith(list.current());
    // The same function keeps working: callers may hold it across updates.
    expect(list.update).toBe(update);
  });

  it("starts from the stored crews without writing them back", () => {
    const publish = vi.fn();
    const list = createCrewList(publish);
    // An unreadable store loads as []; saving that would erase the crews.
    list.start([]);
    expect(publish).not.toHaveBeenCalled();
    list.start([crew("a")]);
    expect(list.current().map((c) => c.id)).toEqual(["a"]);
    expect(publish).not.toHaveBeenCalled();
  });

  it("applies updates on top of joined crews and never revives a removed one", () => {
    const list = createCrewList(() => {});
    list.replace([crew("a")]);
    list.replace([...list.current(), crew("b")]);
    list.update(crew("a", "A2"));
    expect(list.current().map((c) => c.name)).toEqual(["A2", "b"]);
    list.replace(list.current().filter((c) => c.id !== "a"));
    list.update(crew("a", "late"));
    expect(list.current().map((c) => c.id)).toEqual(["b"]);
  });
});
