import { describe, expect, it } from "vitest";
import { headerScene } from "./headerScene";

const at = (month: number, day: number, hour: number, minute = 0) =>
  headerScene(new Date(2026, month - 1, day, hour, minute));

describe("headerScene", () => {
  it.each([
    [4, 59, "night"],
    [5, 0, "dawn"],
    [7, 0, "sunrise"],
    [10, 0, "day"],
    [16, 59, "day"],
    [17, 0, "evening"],
    [22, 0, "night"],
    [0, 0, "night"],
  ])("%i:%i shows %s", (hour, minute, scene) => {
    expect(at(3, 14, hour, minute)).toBe(scene);
  });

  it("shows Christmas every other evening from December 6 to January 1", () => {
    expect([5, 6, 7, 8, 9].map((day) => at(12, day, 20))).toEqual([
      "evening",
      "christmas",
      "evening",
      "christmas",
      "evening",
    ]);
    expect(at(1, 1, 20)).toBe("christmas");
    expect(at(1, 2, 20)).toBe("evening");
  });

  it("shows Christmas every evening from December 24 to 26", () => {
    expect([24, 25, 26].map((day) => at(12, day, 20))).toEqual(
      Array(3).fill("christmas"),
    );
  });

  it("keeps one evening's picture until the morning", () => {
    expect([at(12, 26, 23), at(12, 27, 3)]).toEqual(["christmas", "christmas"]);
    expect([at(12, 27, 23), at(12, 28, 3)]).toEqual(["night", "night"]);
    expect(at(1, 2, 3)).toBe("christmas");
  });

  it("leaves the days alone in December", () => {
    expect(at(12, 25, 12)).toBe("day");
    expect(at(12, 25, 6)).toBe("dawn");
  });
});
