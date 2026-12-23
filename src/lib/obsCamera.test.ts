import { describe, expect, it } from "vitest";
import { isObsVirtualCamera, isVirtualCamera } from "./obsCamera";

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

describe("isVirtualCamera", () => {
  it("covers OBS and generic virtual cameras but not physical C920", () => {
    expect(isVirtualCamera("OBS Virtual Camera")).toBe(true);
    expect(isVirtualCamera("Virtual Camera")).toBe(true);
    expect(isVirtualCamera("v4l2loopback")).toBe(true);
    expect(isVirtualCamera("DroidCam Source")).toBe(true);
    expect(isVirtualCamera("HD Pro Webcam C920")).toBe(false);
    expect(isVirtualCamera("")).toBe(false);
  });
});
