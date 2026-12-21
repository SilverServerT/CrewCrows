import { describe, expect, it } from "vitest";
import {
  ACCENTS,
  accentPreset,
  backgroundVarsFor,
  hexToHsl,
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

  it("tints the background ramp from the preset hue", () => {
    const green = backgroundVarsFor(accentPreset("green"), "dark");
    const ocean = backgroundVarsFor(accentPreset("ocean"), "dark");
    expect(green["--bg-deep"]).not.toBe(ocean["--bg-deep"]);
    const Ls = ["--bg-deep", "--bg-panel", "--bg-elevated", "--bg-hover"].map(
      (k) => hexToHsl(green[k]!).l,
    );
    expect(Ls[0]).toBeLessThan(Ls[1]!);
    expect(Ls[1]).toBeLessThan(Ls[2]!);
    expect(Ls[2]).toBeLessThan(Ls[3]!);

    const light = backgroundVarsFor(accentPreset("green"), "light");
    expect(hexToHsl(light["--bg-deep"]!).l).toBeGreaterThan(80);
    expect(hexToHsl(green["--bg-deep"]!).l).toBeLessThan(20);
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
