import { describe, expect, it } from "vitest";
import type { Channel } from "../config";
import {
  buildCrewRoomCatalog,
  mergeRoomCatalog,
  parseCrewRoomCatalog,
} from "./roomCatalog";

const rooms = [{ id: "website", name: "Website", mode: "voice" as const }];

/** As 1.28 sends it: every room of the crew, with projects. */
const from128 = {
  from: "Peer2",
  ts: 1_760_000_000_000,
  rooms: [
    { id: "general", name: "General", mode: "video" },
    {
      id: "build-room",
      name: "Build Room",
      mode: "code",
      preset: "build-room",
      project: {
        repoUrl: "https://github.com/example/site.git",
        defaultBranch: "main",
        buildCommand: "npm run build",
        outputDir: "dist",
        verifyCommand: "npm test",
        updatedAt: 1_760_000_000_000,
      },
    },
    { id: "web", name: "Our site", mode: "code" },
  ],
};

describe("crew room catalog envelopes", () => {
  it("builds and parses round-trip", () => {
    const built = buildCrewRoomCatalog({ from: "Peer2", ts: 99, rooms });
    expect(built).toEqual({ from: "Peer2", ts: 99, rooms });
    expect(parseCrewRoomCatalog(built)).toEqual(built);
  });

  it("build rejects invalid input", () => {
    expect(
      buildCrewRoomCatalog({ from: "", ts: 1, rooms }),
    ).toBeNull();
    expect(
      buildCrewRoomCatalog({ from: "Peer2", ts: 0, rooms }),
    ).toBeNull();
    expect(
      buildCrewRoomCatalog({ from: "Peer2", ts: 1, rooms: [] }),
    ).toBeNull();
    expect(
      buildCrewRoomCatalog({
        from: "Peer2",
        ts: 1,
        rooms: [{ id: "", name: "x", mode: "voice" }],
      }),
    ).toBeNull();
    expect(
      buildCrewRoomCatalog({
        from: "Peer2",
        ts: 1,
        rooms: [{ id: "x", name: "X", mode: "evil" as never }],
      }),
    ).toBeNull();
  });

  it("preserves valid room presets and drops invalid ones", () => {
    const withPreset = [
      {
        id: "game-night",
        name: "Game Night",
        mode: "voice" as const,
        preset: "game-night" as const,
      },
    ];
    const built = buildCrewRoomCatalog({
      from: "Peer2",
      ts: 99,
      rooms: withPreset,
    });
    expect(built?.rooms).toEqual(withPreset);
    expect(parseCrewRoomCatalog(built)?.rooms).toEqual(withPreset);

    const parsed = parseCrewRoomCatalog({
      from: "Peer2",
      ts: 99,
      rooms: [
        {
          id: "game-night",
          name: "Game Night",
          mode: "voice",
          preset: "game-night",
        },
        {
          id: "build-room",
          name: "Build Room",
          mode: "voice",
          preset: "custom",
        },
      ],
    });
    expect(parsed?.rooms).toEqual([
      {
        id: "game-night",
        name: "Game Night",
        mode: "voice",
        preset: "game-night",
      },
      { id: "build-room", name: "Build Room", mode: "voice" },
    ]);
  });

  it("parse drops invalid rooms and keeps valid ones", () => {
    const parsed = parseCrewRoomCatalog({
      from: "Peer2",
      ts: 99,
      rooms: [
        ...rooms,
        { id: "bad", name: "Bad", mode: "evil" },
        { id: "x", name: "X", mode: "video", project: "junk" },
      ],
    });
    expect(parsed).toEqual({
      from: "Peer2",
      ts: 99,
      rooms: [
        ...rooms,
        { id: "x", name: "X", mode: "video" },
      ],
    });
    expect(parseCrewRoomCatalog({ from: "Peer2", ts: 99, rooms: [] })).toBeNull();
    expect(parseCrewRoomCatalog("junk")).toBeNull();
  });
});

describe("mergeRoomCatalog", () => {
  const baseLocal = (): { channels: Channel[]; customChannels: Channel[] } => ({
    channels: [{ id: "general", name: "General", mode: "video" }],
    customChannels: [{ id: "website", name: "Website", mode: "voice" }],
  });

  it("adds unknown rooms to customChannels, each once", () => {
    const local = baseLocal();
    const api = { id: "api", name: "API", mode: "voice" as const };
    const result = mergeRoomCatalog(local, {
      from: "Peer2",
      ts: 5,
      rooms: [api, { ...api, name: "Again" }],
    });
    expect(result.changed).toBe(true);
    expect(result.customChannels).toEqual([...local.customChannels, api]);
    expect(local.customChannels).toHaveLength(1);
  });

  it("leaves known rooms as they are and reports changed=false", () => {
    const local = baseLocal();
    const result = mergeRoomCatalog(local, {
      from: "Peer2",
      ts: 5,
      rooms: [
        { id: "general", name: "Renamed", mode: "idle" },
        { id: "website", name: "Renamed", mode: "video", preset: "image-gen" },
      ],
    });
    expect(result.changed).toBe(false);
    expect(result.customChannels).toBe(local.customChannels);
  });

  it("preserves preset on newly added catalog rooms", () => {
    const local = baseLocal();
    const result = mergeRoomCatalog(local, {
      from: "Peer2",
      ts: 5,
      rooms: [
        {
          id: "game-night",
          name: "Game Night",
          mode: "voice",
          preset: "game-night",
        },
      ],
    });
    expect(result.changed).toBe(true);
    expect(result.customChannels[result.customChannels.length - 1]).toEqual({
      id: "game-night",
      name: "Game Night",
      mode: "voice",
      preset: "game-night",
    });
  });
});

describe("friends on version 1.28", () => {
  const plain: Channel[] = [
    { id: "build-room", name: "Build Room", mode: "voice" },
    { id: "web", name: "Our site", mode: "voice" },
  ];
  const general: Channel = { id: "general", name: "General", mode: "video" };

  it("show us their build rooms as voice rooms", () => {
    const catalog = parseCrewRoomCatalog({ sendData: { crewRooms: from128 } });
    expect(catalog?.rooms).toEqual([general, ...plain]);
    const merged = mergeRoomCatalog({ channels: [general], customChannels: [] }, catalog!);
    expect(merged.customChannels).toEqual(plain);
  });

  it("do not change the rooms we already have, however often they repeat it", () => {
    const local = { channels: [general, plain[0]!], customChannels: [plain[1]!] };
    const merged = mergeRoomCatalog(local, parseCrewRoomCatalog(from128)!);
    expect(merged).toEqual({ customChannels: local.customChannels, changed: false });
  });

  it("get no project from us, the only part 1.28 takes over for a known room", () => {
    const sent = buildCrewRoomCatalog({
      from: "Alex",
      ts: 1,
      rooms: from128.rooms as unknown as Channel[],
    });
    expect(sent?.rooms).toEqual([general, ...plain]);
  });
});

describe("number of rooms", () => {
  const many = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, i) => ({
      id: `${prefix}-${i}`,
      name: `Room ${prefix} ${i}`,
      mode: "voice" as const,
    }));

  it("stops adding rooms from others at 64", () => {
    const local = { channels: many("a", 4), customChannels: many("b", 58) };
    const merged = mergeRoomCatalog(local, {
      from: "Peer2",
      ts: 1,
      rooms: many("c", 10),
    });
    expect(local.channels.length + merged.customChannels.length).toBe(64);
    expect(merged.customChannels.at(-1)?.id).toBe("c-1");
  });

  it("shares the first 64 rooms of a longer list instead of none", () => {
    const built = buildCrewRoomCatalog({ from: "Alex", ts: 1, rooms: many("a", 80) });
    expect(built?.rooms.length).toBe(64);
  });
});

describe("room ids that are built-in property names", () => {
  const named = (id: string) => ({ id, name: "Room", mode: "voice" as const });

  it("are left out of a list from someone else", () => {
    const parsed = parseCrewRoomCatalog({
      from: "Peer2",
      ts: 1,
      rooms: ["constructor", "__proto__", "toString", "fine"].map(named),
    });
    expect(parsed?.rooms.map((r) => r.id)).toEqual(["fine"]);
  });
});
