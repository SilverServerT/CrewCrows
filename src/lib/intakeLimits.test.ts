import { describe, expect, it } from "vitest";
import { BURST_CHIME_MIN_GAP_MS, shouldPlayBurstChime } from "./intakeLimits";

describe("burst chime throttle", () => {
  it("plays the first chime and suppresses within the default 3s gap", () => {
    expect(shouldPlayBurstChime(1_000, null)).toBe(true);
    expect(shouldPlayBurstChime(1_000, undefined)).toBe(true);
    expect(shouldPlayBurstChime(1_000, 1_000)).toBe(false);
    expect(shouldPlayBurstChime(3_999, 1_000)).toBe(false);
    expect(shouldPlayBurstChime(4_000, 1_000)).toBe(true);
    expect(BURST_CHIME_MIN_GAP_MS).toBe(3_000);
  });

  it("suppresses on a backwards clock tick", () => {
    expect(shouldPlayBurstChime(900, 1_000)).toBe(false);
  });

  it("respects a custom minimum gap and zero gap", () => {
    expect(shouldPlayBurstChime(1_500, 1_000, 500)).toBe(true);
    expect(shouldPlayBurstChime(1_499, 1_000, 500)).toBe(false);
    expect(shouldPlayBurstChime(1_000, 1_000, 0)).toBe(true);
  });

  it("coalesces a 56-job burst into about 2 chimes", () => {
    let lastPlayedAt: number | null = null;
    let plays = 0;
    for (let i = 0; i < 56; i += 1) {
      // Simulated 5.5s burst, one job every 100ms (fake clock).
      const fakeNow = 1_000 + i * 100;
      if (shouldPlayBurstChime(fakeNow, lastPlayedAt)) {
        plays += 1;
        lastPlayedAt = fakeNow;
      }
    }
    expect(plays).toBe(2); // t=1_000 and t=4_000
    expect(lastPlayedAt).toBe(4_000);
  });

  it("still chimes for spaced-out text whispers", () => {
    let lastPlayedAt: number | null = null;
    const spacedTimes = [0, 4_000, 8_500, 20_000];
    let plays = 0;
    for (const now of spacedTimes) {
      if (shouldPlayBurstChime(now, lastPlayedAt)) {
        plays += 1;
        lastPlayedAt = now;
      }
    }
    expect(plays).toBe(4);
  });
});
