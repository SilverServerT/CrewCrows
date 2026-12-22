import { describe, expect, it } from "vitest";
import {
  formatChatTime,
  loadTime24h,
  saveTime24h,
  TIME24H_STORAGE_KEY,
  type TimeStorage,
} from "./timeFormat";

function fakeStorage(initial: Record<string, string> = {}): TimeStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

// Local wall-clock construction: formatted back in the same local
// timezone, so these are deterministic in any TZ.
const EVENING = new Date(2024, 0, 15, 20, 4).getTime();
const MORNING = new Date(2024, 0, 15, 8, 4).getTime();
const MIDNIGHT = new Date(2024, 0, 15, 0, 4).getTime();

describe("formatChatTime", () => {
  it("renders 24-hour time in an en-GB locale", () => {
    expect(formatChatTime(EVENING, true, "en-GB")).toBe("20:04");
    expect(formatChatTime(MORNING, true, "en-GB")).toBe("08:04");
    expect(formatChatTime(MIDNIGHT, true, "en-GB")).toBe("00:04");
  });

  it("forces the 24-hour cycle even in a 12-hour locale", () => {
    const out = formatChatTime(EVENING, true, "en-US");
    expect(out).toContain("20");
    expect(out).toContain("04");
    expect(out).not.toContain("PM");
  });

  it("renders 12-hour time with a PM marker in an en-US locale", () => {
    const out = formatChatTime(EVENING, false, "en-US");
    expect(out).toContain("08");
    expect(out).toContain("04");
    expect(out).toContain("PM");
  });

  it("renders 12-hour morning/midnight with an AM marker", () => {
    const morning = formatChatTime(MORNING, false, "en-US");
    expect(morning).toContain("08");
    expect(morning).toContain("AM");
    const midnight = formatChatTime(MIDNIGHT, false, "en-US");
    expect(midnight).toContain("12");
    expect(midnight).toContain("AM");
  });
});

describe("time24h preference", () => {
  it("uses the crew.time24h.v1 storage key", () => {
    expect(TIME24H_STORAGE_KEY).toBe("crew.time24h.v1");
  });

  it("defaults to 24-hour when nothing is stored", () => {
    expect(loadTime24h(fakeStorage())).toBe(true);
  });

  it("round-trips the choice", () => {
    const storage = fakeStorage();
    saveTime24h(false, storage);
    expect(storage.getItem(TIME24H_STORAGE_KEY)).toBe("0");
    expect(loadTime24h(storage)).toBe(false);
    saveTime24h(true, storage);
    expect(storage.getItem(TIME24H_STORAGE_KEY)).toBe("1");
    expect(loadTime24h(storage)).toBe(true);
  });

  it("treats invalid stored values as the 24-hour default", () => {
    expect(loadTime24h(fakeStorage({ "crew.time24h.v1": "yes" }))).toBe(true);
    expect(loadTime24h(fakeStorage({ "crew.time24h.v1": "" }))).toBe(true);
  });
});
