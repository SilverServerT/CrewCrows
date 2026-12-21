import { describe, expect, it } from "vitest";
import { AVATAR_KEYS, avatarIndexForName } from "./avatar";

describe("avatarIndexForName", () => {
  it("is deterministic for the same name", () => {
    expect(avatarIndexForName("SilverServerT")).toBe(
      avatarIndexForName("SilverServerT"),
    );
  });

  it("always lands in range", () => {
    for (const name of ["", "A", "Peer2", "x".repeat(200), "Ünïcödé"]) {
      const idx = avatarIndexForName(name);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(AVATAR_KEYS.length);
    }
  });

  it("spreads different names across avatars", () => {
    const picks = new Set(
      ["Sam", "Alex", "Jordan", "Riley", "Casey", "Morgan", "Jamie", "Robin"].map(
        avatarIndexForName,
      ),
    );
    expect(picks.size).toBeGreaterThanOrEqual(5);
  });
});
