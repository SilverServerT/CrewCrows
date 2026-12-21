import { describe, expect, it } from "vitest";
import {
  ACCENTS,
  accentPreset,
  loadAccent,
  saveAccent,
  type AccentStorage,
} from "./accent";

function fakeStorage(initial: Record<string, string> = {}): AccentStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

describe("accent presets", () => {
  it("defaults to Crow Green", () => {
    expect(accentPreset("green").label).toBe("Crow Green");
    expect(loadAccent(fakeStorage())).toBe("green");
    expect(loadAccent(null)).toBe("green");
  });

  it("round-trips a saved choice and rejects unknown ids", () => {
    const storage = fakeStorage();
    saveAccent("ocean", storage);
    expect(loadAccent(storage)).toBe("ocean");
    expect(loadAccent(fakeStorage({ "crew.accent.v1": "bogus" }))).toBe("green");
    saveAccent("bogus", storage);
    expect(loadAccent(storage)).toBe("green");
  });

  it("every preset carries the full token set", () => {
    for (const a of ACCENTS) {
      expect(a.accent).toMatch(/^#[0-9a-f]{6}$/);
      expect(a.strong).toMatch(/^#[0-9a-f]{6}$/);
      expect(a.light).toMatch(/^#[0-9a-f]{6}$/);
      expect(a.rgb).toMatch(/^\d+,\d+,\d+$/);
    }
  });
});
