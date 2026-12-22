import { describe, expect, it } from "vitest";
import { isObsVirtualCamera } from "./obsCamera";

describe("isObsVirtualCamera", () => {
  it("matches OBS Virtual Camera labels", () => {
    expect(isObsVirtualCamera("OBS Virtual Camera")).toBe(true);
    expect(isObsVirtualCamera("obs virtual camera (v4l2)")).toBe(true);
    expect(isObsVirtualCamera("OBS Virtual Camera #2")).toBe(true);
  });
  it("ignores physical cameras and empty labels", () => {
    expect(isObsVirtualCamera("HD Pro Webcam C920")).toBe(false);
    expect(isObsVirtualCamera("Virtual Camera")).toBe(false);
    expect(isObsVirtualCamera("")).toBe(false);
    expect(isObsVirtualCamera(undefined)).toBe(false);
    expect(isObsVirtualCamera(null)).toBe(false);
  });
});
