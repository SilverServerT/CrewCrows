import { describe, expect, it } from "vitest";
import { parseChannels, slugifyRoomId, uniqueRoomId } from "./config";

describe("room id slugs", () => {
  it("slugifies names deterministically", () => {
    expect(slugifyRoomId("My Cool Room!")).toBe("my-cool-room");
    expect(slugifyRoomId("  Gaming  Nights ")).toBe("gaming-nights");
    expect(slugifyRoomId("ImageGen")).toBe("image-gen");
    expect(slugifyRoomId("ImageGen 2")).toBe("image-gen-2");
    expect(slugifyRoomId("!!!")).toBe("room");
    expect(slugifyRoomId("")).toBe("room");
  });

  it("suffixes collisions", () => {
    expect(uniqueRoomId("General", ["general"])).toBe("general-2");
    expect(uniqueRoomId("General", ["general", "general-2"])).toBe("general-3");
    expect(uniqueRoomId("New Room", ["general"])).toBe("new-room");
  });
});

describe("parseChannels", () => {
  it("parses id:Label:mode entries", () => {
    expect(
      parseChannels("general:General:video,afk:AFK:voice"),
    ).toEqual([
      { id: "general", name: "General", mode: "video" },
      { id: "afk", name: "AFK", mode: "voice" },
    ]);
  });

  it("parses idle mode for presence-only rooms", () => {
    expect(parseChannels("afk:AFK:idle,voice:Voice:voice")).toEqual([
      { id: "afk", name: "AFK", mode: "idle" },
      { id: "voice", name: "Voice", mode: "voice" },
    ]);
  });

  it("parses code mode for live-preview channels", () => {
    expect(parseChannels("code:Code:code")).toEqual([
      { id: "code", name: "Code", mode: "code" },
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

  it("falls back to the five default rooms when nothing parses", () => {
    const fallback = parseChannels(",,,");
    expect(fallback).toEqual([
      { id: "general", name: "General", mode: "video" },
      { id: "hangout", name: "Hangout", mode: "video" },
      { id: "afk", name: "AFK", mode: "idle" },
      {
        id: "build-room",
        name: "Build Room",
        mode: "code",
        preset: "build-room",
      },
      {
        id: "image-gen",
        name: "ImageGen",
        mode: "video",
        preset: "image-gen",
      },
    ]);
    expect(fallback.some((c) => c.id === "voice")).toBe(false);
    expect(parseChannels(undefined)).toEqual(fallback);
    expect(parseChannels("")).toEqual(fallback);
  });
});

describe("room ids that are built-in property names", () => {
  it("are never made from a room name", () => {
    expect(uniqueRoomId("Constructor", [])).toBe("constructor-2");
  });
});
