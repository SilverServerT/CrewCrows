import { describe, expect, it } from "vitest";
import type { Channel } from "../config";
import { aiRoom } from "./aiRooms";

const room = (id: string, name: string, preset?: Channel["preset"]): Channel => ({
  id,
  name,
  mode: "voice",
  ...(preset ? { preset } : {}),
});
const general = room("general", "General");

describe("aiRoom", () => {
  it("puts pictures in ImageGen and texts in Build Room", () => {
    const rooms = [general, room("image-gen", "ImageGen", "image-gen"), room("build-room", "Build Room")];
    expect(aiRoom("picture", rooms)).toBe("image-gen");
    expect(aiRoom("text", rooms)).toBe("build-room");
  });

  it("finds a room that got another id, by its type or its name", () => {
    expect(aiRoom("picture", [general, room("image-gen-2", "Art", "image-gen")])).toBe("image-gen-2");
    expect(aiRoom("text", [general, room("room-7", "build room")])).toBe("room-7");
  });

  it("says so when the crew has no such room", () => {
    expect(aiRoom("picture", [general])).toBeNull();
    expect(aiRoom("text", [general])).toBeNull();
  });
});
