import { describe, expect, it } from "vitest";
import { mergeLevels } from "./levels";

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
