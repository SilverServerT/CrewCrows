import { describe, expect, it } from "vitest";
import {
  BUILD_ROOM_ACCESS_KEY,
  buildRoomAccessKey,
  defaultBuildRoomAccess,
  getBuildRoomAccess,
  loadBuildRoomAccess,
  parseBuildRoomAccessMap,
  saveBuildRoomAccess,
  setBuildRoomAccess,
} from "./buildRoomAccess";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    dump: () => data,
  };
}

describe("buildRoomAccess", () => {
  it("defaults to no repo access", () => {
    expect(getBuildRoomAccess({}, "crew", "dev")).toEqual(
      defaultBuildRoomAccess(),
    );
  });

  it("forces write to imply read and normalizes malformed entries", () => {
    expect(
      parseBuildRoomAccessMap({
        "c:d": { read: false, write: true },
        "c:e": { read: true, write: "yes" },
        "c:f": "nope",
      }),
    ).toEqual({
      "c:d": { read: false, write: false },
      "c:e": { read: true, write: false },
      "c:f": { read: false, write: false },
    });
  });

  it("sets/clears per-room entries without touching other rooms", () => {
    let map = setBuildRoomAccess({}, "c", "dev", { read: true, write: false });
    map = setBuildRoomAccess(map, "c", "ops", { read: true, write: true });
    expect(getBuildRoomAccess(map, "c", "dev")).toEqual({
      read: true,
      write: false,
    });
    expect(getBuildRoomAccess(map, "c", "ops")).toEqual({
      read: true,
      write: true,
    });
    map = setBuildRoomAccess(map, "c", "dev", { read: false, write: true });
    expect(map[buildRoomAccessKey("c", "dev")]).toBeUndefined();
    expect(getBuildRoomAccess(map, "c", "ops").write).toBe(true);
  });

  it("round-trips through storage and tolerates corrupt data", () => {
    const storage = memoryStorage();
    const map = setBuildRoomAccess({}, "c", "dev", {
      read: true,
      write: true,
    });
    saveBuildRoomAccess(map, storage);
    expect(loadBuildRoomAccess(storage)).toEqual(map);

    storage.setItem(BUILD_ROOM_ACCESS_KEY, "{not json");
    expect(loadBuildRoomAccess(storage)).toEqual({});
  });
});
