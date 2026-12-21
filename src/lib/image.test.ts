import { describe, expect, it } from "vitest";
import { computeTargetSize, MAX_IMAGE_DIM } from "./image";

describe("computeTargetSize", () => {
  it("leaves small images untouched", () => {
    expect(computeTargetSize(640, 480, MAX_IMAGE_DIM)).toEqual({
      width: 640,
      height: 480,
    });
  });

  it("scales the longest edge down to maxDim preserving aspect", () => {
    expect(computeTargetSize(1920, 1080, MAX_IMAGE_DIM)).toEqual({
      width: 960,
      height: 540,
    });
    expect(computeTargetSize(800, 2400, MAX_IMAGE_DIM)).toEqual({
      width: 320,
      height: 960,
    });
  });

  it("guards against zero dimensions", () => {
    expect(computeTargetSize(0, 100, MAX_IMAGE_DIM)).toEqual({
      width: 1,
      height: 1,
    });
  });
});
