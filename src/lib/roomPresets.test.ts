import { describe, expect, it } from "vitest";
import { uniqueRoomId, type Channel } from "../config";
import {
  ROOM_PRESETS,
  createRoomFromPreset,
  isChannelPreset,
  isRoomPresetId,
  presetById,
} from "./roomPresets";

const defaults: Channel[] = [
  { id: "general", name: "General", mode: "video" },
  { id: "hangout", name: "Hangout", mode: "video" },
  { id: "afk", name: "AFK", mode: "idle" },
];

describe("room preset definitions", () => {
  it("offers Game Night, Build Room, and ImageGen, keeps Watch Party disabled with a reason", () => {
    expect(ROOM_PRESETS.map((p) => p.id)).toEqual([
      "game-night",
      "watch-party",
      "build-room",
      "image-gen",
      "custom",
    ]);
    const gameNight = presetById("game-night");
    expect(gameNight).toMatchObject({
      label: "Game Night",
      defaultName: "Game Night",
      mode: "voice",
    });
    expect(gameNight?.disabled).toBeFalsy();

    const buildRoom = presetById("build-room");
    expect(buildRoom).toMatchObject({
      label: "Build Room",
      defaultName: "Build Room",
      mode: "code",
    });
    expect(buildRoom?.disabled).toBeFalsy();

    const imageGen = presetById("image-gen");
    expect(imageGen).toMatchObject({
      label: "ImageGen",
      defaultName: "ImageGen",
      mode: "video",
      icon: "🎨",
    });
    expect(imageGen?.disabled).toBeFalsy();
    expect(imageGen?.description).toMatch(/image/i);
    expect(imageGen?.description).toMatch(/voice.*camera/i);

    const watchParty = presetById("watch-party");
    expect(watchParty?.disabled).toBe(true);
    expect(watchParty?.disabledReason).toMatch(/screen-share audio/i);
    expect(watchParty?.disabledReason).toMatch(/coming soon/i);

    expect(presetById("custom")).toMatchObject({ label: "Custom" });
  });

  it("validates preset ids and stored channel presets", () => {
    expect(isRoomPresetId("game-night")).toBe(true);
    expect(isRoomPresetId("image-gen")).toBe(true);
    expect(isRoomPresetId("custom")).toBe(true);
    expect(isRoomPresetId("voice")).toBe(false);
    expect(isRoomPresetId(null)).toBe(false);

    expect(isChannelPreset("game-night")).toBe(true);
    expect(isChannelPreset("watch-party")).toBe(true);
    expect(isChannelPreset("build-room")).toBe(true);
    expect(isChannelPreset("image-gen")).toBe(true);
    expect(isChannelPreset("custom")).toBe(false);
    expect(isChannelPreset("unknown")).toBe(false);
  });
});

describe("createRoomFromPreset", () => {
  it("creates Game Night as a voice room", () => {
    expect(createRoomFromPreset("game-night", defaults)).toEqual({
      name: "Game Night",
      mode: "voice",
      preset: "game-night",
    });
  });

  it("creates Build Room as a code room", () => {
    expect(createRoomFromPreset("build-room", defaults)).toEqual({
      name: "Build Room",
      mode: "code",
      preset: "build-room",
    });
  });

  it("creates ImageGen as a video room with voice and camera", () => {
    expect(createRoomFromPreset("image-gen", defaults)).toEqual({
      name: "ImageGen",
      mode: "video",
      preset: "image-gen",
    });
  });

  it("numbers duplicate ImageGen names and derives a unique id", () => {
    const first = createRoomFromPreset("image-gen", defaults);
    expect(first).not.toBeNull();
    const taken: Channel[] = [
      ...defaults,
      {
        id: uniqueRoomId(first!.name, defaults.map((c) => c.id)),
        name: first!.name,
        mode: first!.mode,
        preset: first!.preset,
      },
    ];
    expect(taken[3]?.id).toBe("image-gen");
    const second = createRoomFromPreset("image-gen", taken);
    expect(second).toEqual({
      name: "ImageGen 2",
      mode: "video",
      preset: "image-gen",
    });
    const id = uniqueRoomId(second!.name, taken.map((c) => c.id));
    expect(id).toBe("image-gen-2");
    expect(taken.some((c) => c.id === id || c.name === second!.name)).toBe(
      false,
    );
  });

  it("never creates disabled or UI-only presets", () => {
    expect(createRoomFromPreset("watch-party", defaults)).toBeNull();
    expect(createRoomFromPreset("custom", defaults)).toBeNull();
  });

  it("gives duplicate presets unique visible names and deterministic ids", () => {
    const first = createRoomFromPreset("game-night", defaults);
    expect(first).not.toBeNull();
    const taken: Channel[] = [
      ...defaults,
      {
        id: uniqueRoomId(first!.name, defaults.map((c) => c.id)),
        name: first!.name,
        mode: first!.mode,
        preset: first!.preset,
      },
    ];
    const second = createRoomFromPreset("game-night", taken);
    expect(second).toEqual({
      name: "Game Night 2",
      mode: "voice",
      preset: "game-night",
    });
    const id = uniqueRoomId(second!.name, taken.map((c) => c.id));
    expect(id).toBe("game-night-2");
    expect(taken.some((c) => c.id === id || c.name === second!.name)).toBe(
      false,
    );

    const withSecond: Channel[] = [
      ...taken,
      { id, name: second!.name, mode: second!.mode, preset: second!.preset },
    ];
    expect(createRoomFromPreset("game-night", withSecond)?.name).toBe(
      "Game Night 3",
    );
  });

  it("dedupes case-insensitively against existing room labels", () => {
    const existing: Channel[] = [
      ...defaults,
      { id: "games", name: "  game night ", mode: "voice" },
    ];
    expect(createRoomFromPreset("game-night", existing)?.name).toBe(
      "Game Night 2",
    );
  });
});
