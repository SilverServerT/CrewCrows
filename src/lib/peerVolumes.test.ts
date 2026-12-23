import { describe, expect, it } from "vitest";
import {
  PEER_VOLUMES_STORAGE_KEY,
  buildPeerVolumeCommand,
  defaultPeerVolumePref,
  effectivePeerVolume,
  loadPeerVolumes,
  peerVolumeKey,
  peerVolumePrefFor,
  sanitizePeerVolumesMap,
  savePeerVolumes,
  setPeerVolumePref,
} from "./peerVolumes";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    data,
  };
}

describe("peerVolumes", () => {
  it("normalizes names case/whitespace-insensitively", () => {
    expect(peerVolumeKey("  Alice   Smith ")).toBe("alice smith");
    expect(peerVolumeKey("")).toBe("");
  });

  it("persists non-default volume and mute per person by name", () => {
    const store = memoryStorage();
    let map = setPeerVolumePref({}, "Alice", { volume: 0.35 });
    map = setPeerVolumePref(map, "Bob", { muted: true });
    const saved = savePeerVolumes(map, store);
    expect(saved).toEqual({
      alice: { volume: 0.35, muted: false },
      bob: { volume: 1, muted: true },
    });
    expect(JSON.parse(store.data.get(PEER_VOLUMES_STORAGE_KEY) || "")).toEqual(saved);
    expect(loadPeerVolumes(store)).toEqual(saved);
    expect(peerVolumePrefFor(saved, " ALICE ")).toEqual({
      volume: 0.35,
      muted: false,
    });
    expect(peerVolumePrefFor(saved, "Unknown")).toEqual(defaultPeerVolumePref());
  });

  it("mutes without losing slider volume and drops defaults", () => {
    let map = setPeerVolumePref({}, "Alice", { volume: 0.4 });
    map = setPeerVolumePref(map, "Alice", { muted: true });
    expect(peerVolumePrefFor(map, "Alice")).toEqual({
      volume: 0.4,
      muted: true,
    });
    expect(effectivePeerVolume(peerVolumePrefFor(map, "Alice"))).toBe(0);
    map = setPeerVolumePref(map, "Alice", { muted: false });
    expect(effectivePeerVolume(peerVolumePrefFor(map, "Alice"))).toBe(0.4);
    map = setPeerVolumePref(map, "Alice", { volume: 1, muted: false });
    expect(map).toEqual({});
  });

  it("sanitizes corrupt entries and clamps volume", () => {
    const clean = sanitizePeerVolumesMap({
      Alice: { volume: 5, muted: true },
      Bob: { volume: "loud" },
      "__proto__": { volume: 0.1 },
      Carol: null,
    });
    expect(clean).toEqual({ alice: { volume: 1, muted: true } });
    expect(loadPeerVolumes(null)).toEqual({});
  });

  it("builds the VDO target volume command using the stream ID", () => {
    expect(buildPeerVolumeCommand("stream123", { volume: 0.5, muted: false })).toEqual({
      volume: 0.5,
      target: "stream123",
    });
    expect(buildPeerVolumeCommand("stream123", { volume: 0.5, muted: true })).toEqual({
      volume: 0,
      target: "stream123",
    });
  });
});
