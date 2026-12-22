import { describe, expect, it } from "vitest";
import { computePeakLevel, decayPeak, isSpeakingLevel } from "./micLevel";

describe("computePeakLevel", () => {
  it("silence (all 128) is zero", () => {
    expect(computePeakLevel(new Uint8Array([128, 128, 128]))).toBe(0);
  });

  it("measures peak deviation in both directions", () => {
    expect(computePeakLevel(new Uint8Array([128, 255, 128]))).toBeCloseTo(
      127 / 128,
    );
    expect(computePeakLevel(new Uint8Array([128, 0]))).toBe(1);
    expect(computePeakLevel(new Uint8Array([128, 192]))).toBeCloseTo(0.5);
  });

  it("empty input is zero", () => {
    expect(computePeakLevel(new Uint8Array([]))).toBe(0);
  });
});

describe("decayPeak", () => {
  it("attacks instantly and decays overnight", () => {
    expect(decayPeak(0, 0.6)).toBe(0.6);
    expect(decayPeak(0.6, 0.1)).toBeCloseTo(0.51);
    expect(decayPeak(0.6, 0.9)).toBe(0.9);
  });
});

describe("isSpeakingLevel", () => {
  it("uses the roster 0.08 threshold", () => {
    expect(isSpeakingLevel(0.08)).toBe(false);
    expect(isSpeakingLevel(0.09)).toBe(true);
    expect(isSpeakingLevel(0)).toBe(false);
  });
});
