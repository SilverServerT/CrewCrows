import { describe, expect, it } from "vitest";
import {
  DEFAULT_MUTE_ACCELERATOR,
  HOLD_INTERRUPT_GUARD_MS,
  MUTE_HOTKEY_STORAGE_KEY,
  formatAccelerator,
  keyEventToAccelerator,
  loadMuteHotkeySettings,
  matchesAccelerator,
  normalizeAccelerator,
  sanitizeMuteHotkeySettings,
  shouldApplyHotkeyToggle,
  saveMuteHotkeySettings,
} from "./muteHotkey";

function storage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    data,
  };
}

describe("muteHotkey settings", () => {
  it("defaults to disabled with CommandOrControl+Shift+M", () => {
    expect(loadMuteHotkeySettings(storage())).toEqual({
      enabled: false,
      accelerator: DEFAULT_MUTE_ACCELERATOR,
    });
    expect(sanitizeMuteHotkeySettings({ enabled: "yes", accelerator: "bad" })).toEqual({
      enabled: false,
      accelerator: DEFAULT_MUTE_ACCELERATOR,
    });
  });

  it("persists enabled + rebound accelerator", () => {
    const store = storage();
    const saved = saveMuteHotkeySettings(
      { enabled: true, accelerator: "Control+Alt+M" },
      store,
    );
    expect(saved).toEqual({ enabled: true, accelerator: "Control+Alt+M" });
    expect(JSON.parse(store.data.get(MUTE_HOTKEY_STORAGE_KEY) || "")).toEqual(saved);
    expect(loadMuteHotkeySettings(store)).toEqual(saved);
  });

  it("normalizes valid accelerators and rejects modifier-only/plain keys", () => {
    expect(normalizeAccelerator("CommandOrControl+Shift+m")).toBe(
      "CommandOrControl+Shift+M",
    );
    expect(normalizeAccelerator("Ctrl+Shift+M")).toBe("Control+Shift+M");
    expect(normalizeAccelerator("F9")).toBe("F9");
    expect(normalizeAccelerator("M")).toBeNull();
    expect(normalizeAccelerator("Control+Shift")).toBeNull();
    expect(normalizeAccelerator("Bogus+M")).toBeNull();
    expect(formatAccelerator("CommandOrControl+Shift+M")).toBe("Ctrl+Shift+M");
  });

  it("captures keyboard events into accelerators and matches them", () => {
    const event = {
      key: "m",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: true,
    };
    expect(keyEventToAccelerator(event)).toBe("Control+Shift+M");
    expect(matchesAccelerator(event, "CommandOrControl+Shift+M")).toBe(true);
    expect(matchesAccelerator(event, "Control+Shift+M")).toBe(true);
    expect(matchesAccelerator(event, "Control+Alt+M")).toBe(false);
    expect(
      matchesAccelerator({ ...event, key: "Control" }, "Control+Shift+M"),
    ).toBe(false);
    expect(
      keyEventToAccelerator({
        key: "Control",
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBeNull();
  });
});

describe("global toggle after an interrupted hold", () => {
  const at = (now: number, micLive: boolean, muteOnly = false) =>
    shouldApplyHotkeyToggle({
      now,
      guardUntil: HOLD_INTERRUPT_GUARD_MS,
      micLive,
      muteOnly,
    });

  it("cannot re-open the mic for the longest usual repeat delay", () => {
    expect(at(701, false)).toBe(false);
    expect(at(1200, false)).toBe(false);
  });

  it("still lets a deliberate press mute during the guard", () => {
    expect(at(100, true)).toBe(true);
  });

  it("toggles normally once the guard has passed", () => {
    expect(at(HOLD_INTERRUPT_GUARD_MS, false)).toBe(true);
    expect(at(HOLD_INTERRUPT_GUARD_MS, true)).toBe(true);
  });

  it("a mute-only trigger never unmutes", () => {
    expect(at(9999, false, true)).toBe(false);
    expect(at(9999, true, true)).toBe(true);
  });
});
