import { describe, expect, it } from "vitest";
import { createLevelStore, mergeLevels, ownLevel } from "./levels";

describe("mergeLevels", () => {
  it("keeps the previous object when every value is equal", () => {
    const prev = { me: 0, maya: 0.4 };
    expect(mergeLevels(prev, { me: 0, maya: 0.4 })).toBe(prev);
    expect(mergeLevels(prev, { maya: 0.4 })).toBe(prev);
  });

  it("returns a new object for a changed or new value, also a new zero", () => {
    const prev = { me: 0 };
    expect(mergeLevels(prev, { me: 0.2 })).toEqual({ me: 0.2 });
    expect(mergeLevels(prev, { maya: 0 })).toEqual({ me: 0, maya: 0 });
    expect(prev).toEqual({ me: 0 });
  });
});

describe("createLevelStore", () => {
  it("tells listeners about a change, and only about a change", () => {
    const store = createLevelStore();
    let calls = 0;
    const stop = store.subscribe(() => (calls += 1));
    store.set((prev) => mergeLevels(prev, { maya: 0.4 }));
    expect(store.get()).toEqual({ maya: 0.4 });
    store.set((prev) => mergeLevels(prev, { maya: 0.4 }));
    expect(calls).toBe(1);
    stop();
    store.set({});
    expect(calls).toBe(1);
  });
});

describe("ownLevel", () => {
  const maya = { streamID: "s1", label: "Maya" };

  it("prefers the learned own stream, also when it is silent", () => {
    expect(ownLevel({ me: 0, other: 0.5 }, "me", [])).toBe(0);
  });

  it("falls back to the one level that belongs to no peer", () => {
    expect(ownLevel({ s1: 0.9, x: 0.3 }, null, [maya])).toBe(0.3);
    expect(ownLevel({ Maya: 0.9, x: 0.3 }, "gone", [maya])).toBe(0.3);
  });

  it("is unknown when no level or more than one could be ours", () => {
    expect(ownLevel({ s1: 0.9 }, null, [maya])).toBeNull();
    expect(ownLevel({ x: 0.1, y: 0.2 }, null, [maya])).toBeNull();
  });
});
