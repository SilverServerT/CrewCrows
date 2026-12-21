import { describe, expect, it } from "vitest";
import {
  loadThemeMode,
  resolveTheme,
  saveThemeMode,
  type ThemeStorage,
} from "./theme";

function fakeStorage(initial: Record<string, string> = {}): ThemeStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

describe("theme mode", () => {
  it("defaults to auto and round-trips choices", () => {
    const storage = fakeStorage();
    expect(loadThemeMode(storage)).toBe("auto");
    saveThemeMode("light", storage);
    expect(loadThemeMode(storage)).toBe("light");
    saveThemeMode("dark", storage);
    expect(loadThemeMode(storage)).toBe("dark");
  });

  it("rejects unknown stored values", () => {
    expect(
      loadThemeMode(fakeStorage({ "crew.themeMode.v1": "sepia" })),
    ).toBe("auto");
  });

  it("resolves auto from the system preference, honors forced modes", () => {
    expect(resolveTheme("auto", true)).toBe("light");
    expect(resolveTheme("auto", false)).toBe("dark");
    expect(resolveTheme("light", false)).toBe("light");
    expect(resolveTheme("dark", true)).toBe("dark");
  });
});
