import { describe, expect, it } from "vitest";
import {
  BUILD_ROOM_ACCESS_KEY,
  buildRoomAccessKey,
  allowsAgentWriteTools,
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
        "c:d": { read: false, write: true, allowRemoteWrite: true },
        "c:e": { read: true, write: "yes" },
        "c:f": "nope",
        "c:g": { read: true, write: true },
        "c:h": { read: true, write: true, allowRemoteWrite: true },
      }),
    ).toEqual({
      "c:d": { read: false, write: false, allowRemoteWrite: false },
      "c:e": { read: true, write: false, allowRemoteWrite: false },
      "c:f": { read: false, write: false, allowRemoteWrite: false },
      "c:g": { read: true, write: true, allowRemoteWrite: false },
      "c:h": { read: true, write: true, allowRemoteWrite: true },
    });
  });

  it("sets/clears per-room entries without touching other rooms", () => {
    let map = setBuildRoomAccess({}, "c", "dev", {
      read: true,
      write: false,
      allowRemoteWrite: false,
    });
    map = setBuildRoomAccess(map, "c", "ops", {
      read: true,
      write: true,
      allowRemoteWrite: false,
    });
    expect(getBuildRoomAccess(map, "c", "dev")).toEqual({
      read: true,
      write: false,
      allowRemoteWrite: false,
    });
    expect(getBuildRoomAccess(map, "c", "ops")).toEqual({
      read: true,
      write: true,
      allowRemoteWrite: false,
    });
    map = setBuildRoomAccess(map, "c", "dev", {
      read: false,
      write: true,
      allowRemoteWrite: true,
    });
    expect(map[buildRoomAccessKey("c", "dev")]).toBeUndefined();
    expect(getBuildRoomAccess(map, "c", "ops").write).toBe(true);
  });

  it("keeps remote jobs read-only unless allowRemoteWrite is explicitly enabled", () => {
    const readOnly = { read: true, write: false, allowRemoteWrite: false };
    const localWrite = { read: true, write: true, allowRemoteWrite: false };
    const remoteWrite = { read: true, write: true, allowRemoteWrite: true };
    expect(allowsAgentWriteTools(readOnly, true)).toBe(false);
    expect(allowsAgentWriteTools(localWrite, true)).toBe(true);
    expect(allowsAgentWriteTools(localWrite, false)).toBe(false);
    expect(allowsAgentWriteTools(remoteWrite, false)).toBe(true);
    expect(allowsAgentWriteTools(undefined, true)).toBe(false);
  });

  it("round-trips through storage and tolerates corrupt data", () => {
    const storage = memoryStorage();
    const map = setBuildRoomAccess({}, "c", "dev", {
      read: true,
      write: true,
      allowRemoteWrite: true,
    });
    saveBuildRoomAccess(map, storage);
    expect(loadBuildRoomAccess(storage)).toEqual(map);

    storage.setItem(BUILD_ROOM_ACCESS_KEY, "{not json");
    expect(loadBuildRoomAccess(storage)).toEqual({});
  });
});
