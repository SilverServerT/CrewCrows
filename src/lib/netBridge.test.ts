import { afterEach, describe, expect, it, vi } from "vitest";
import { bridgeNetFetch, isAbortError } from "./netBridge";

afterEach(() => vi.unstubAllGlobals());

describe("bridgeNetFetch", () => {
  it("gives the desktop's request function, and nothing in a browser", () => {
    const netFetch = vi.fn();
    vi.stubGlobal("window", { crewDesktop: { netFetch } });
    expect(bridgeNetFetch()).toBe(netFetch);
    vi.stubGlobal("window", { crewDesktop: { netFetch: "no" } });
    expect(bridgeNetFetch()).toBeUndefined();
    vi.stubGlobal("window", {});
    expect(bridgeNetFetch()).toBeUndefined();
  });
});

describe("isAbortError", () => {
  it("knows a stopped request from the browser and from the desktop", () => {
    expect(isAbortError(new DOMException("x", "AbortError"))).toBe(true);
    expect(isAbortError({ name: "AbortError" })).toBe(true);
    expect(isAbortError(new Error("Error invoking: net:timeout"))).toBe(true);
    expect(isAbortError(new Error("refused"))).toBe(false);
    expect(isAbortError(null)).toBe(false);
  });
});
