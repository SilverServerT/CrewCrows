import { describe, expect, it } from "vitest";
import { parseChannels } from "./config";

describe("parseChannels", () => {
  it("parses id:Label:mode entries", () => {
    expect(
      parseChannels("general:General:video,afk:AFK:voice"),
    ).toEqual([
      { id: "general", name: "General", mode: "video" },
      { id: "afk", name: "AFK", mode: "voice" },
    ]);
  });

  it("defaults unknown modes to video and missing names to the id", () => {
    expect(parseChannels("lounge")).toEqual([
      { id: "lounge", name: "lounge", mode: "video" },
    ]);
  });

  it("dedupes channel ids", () => {
    expect(parseChannels("a:A:video,a:A2:voice").length).toBe(1);
  });

  it("falls back when nothing parses", () => {
    const fallback = parseChannels(",,,");
    expect(fallback.length).toBeGreaterThan(0);
    expect(fallback[0]?.id).toBe("general");
    expect(parseChannels(undefined)).toEqual(fallback);
    expect(parseChannels("")).toEqual(fallback);
  });
});
