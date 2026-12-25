import type { RoomProject } from "../config";
import { describe, expect, it } from "vitest";
import type { Channel } from "../config";
import {
  buildCrewRoomCatalog,
  mergeRoomCatalog,
  parseCrewRoomCatalog,
} from "./roomCatalog";

const rooms = [
  {
    id: "website",
    name: "Website",
    mode: "code" as const,
    project: {
      repoUrl: "https://github.com/example/site.git",
      defaultBranch: "main",
      updatedAt: 100,
    },
  },
];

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
        rooms: [{ id: "", name: "x", mode: "code" }],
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
          mode: "code",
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
      { id: "build-room", name: "Build Room", mode: "code" },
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
    customChannels: [
      {
        id: "website",
        name: "Website",
        mode: "code",
        project: { repoUrl: "https://github.com/old/site.git", updatedAt: 50 },
      },
    ],
  });

  it("adds unknown rooms to customChannels", () => {
    const local = baseLocal();
    const result = mergeRoomCatalog(local, {
      from: "Peer2",
      ts: 5,
      rooms: [
        {
          id: "api",
          name: "API",
          mode: "code",
          project: { repoUrl: "git@github.com:example/api.git", updatedAt: 10 },
        },
      ],
    });
    expect(result.changed).toBe(true);
    expect(result.channels).toEqual(local.channels);
    expect(result.customChannels).toEqual([
      ...local.customChannels,
      {
        id: "api",
        name: "API",
        mode: "code",
        project: { repoUrl: "git@github.com:example/api.git", updatedAt: 10 },
      },
    ]);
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

  it("reports a newer project instead of replacing the one this device has", () => {
    const local = baseLocal();
    const from = (project: RoomProject) =>
      mergeRoomCatalog(local, {
        from: "Peer2",
        ts: 5,
        rooms: [{ id: "website", name: "Renamed", mode: "video", project }],
      });
    const moved = from({
      repoUrl: "https://github.com/new/site.git",
      buildCommand: "make",
      updatedAt: 100,
    });
    expect(moved.changed).toBe(false);
    expect(moved.customChannels).toBe(local.customChannels);
    expect(moved.projectChanges).toEqual([
      {
        roomId: "website",
        from: "Peer2",
        ts: 100,
        next: { repoUrl: "https://github.com/new/site.git" },
      },
    ]);
    // Leaving the address out is a change too.
    expect(from({ buildCommand: "make", updatedAt: 100 })).toMatchObject({
      changed: false,
      projectChanges: [{ next: {} }],
    });
    // The same address, newer: nothing to ask, name and kind stay.
    const same = from({ repoUrl: "https://github.com/old/site.git", updatedAt: 100 });
    expect(same.projectChanges).toEqual([]);
    expect(same.customChannels[0]).toEqual({
      id: "website",
      name: "Website",
      mode: "code",
      project: { repoUrl: "https://github.com/old/site.git", updatedAt: 100 },
    });
  });

  it("ignores stale projects and reports changed=false on no-op", () => {
    const local = baseLocal();
    const stale = mergeRoomCatalog(local, {
      from: "Peer2",
      ts: 5,
      rooms: [
        {
          id: "website",
          name: "Website",
          mode: "code",
          project: { repoUrl: "https://github.com/older/site.git", updatedAt: 10 },
        },
        { id: "website2", name: "ignored duplicate", mode: "code" },
      ],
    });
    // The unknown room is still added, so build a pure no-op case separately.
    expect(stale.changed).toBe(true);
    expect(stale.customChannels[0]?.project?.updatedAt).toBe(50);

    const noop = mergeRoomCatalog(local, {
      from: "Peer2",
      ts: 5,
      rooms: [
        {
          id: "website",
          name: "Website",
          mode: "code",
          project: { repoUrl: "https://github.com/older/site.git", updatedAt: 50 },
        },
      ],
    });
    expect(noop.changed).toBe(false);
    expect(noop.channels).toBe(local.channels);
    expect(noop.customChannels).toBe(local.customChannels);
  });

  it("adds project to an existing room without one", () => {
    const local = {
      channels: [{ id: "general", name: "General", mode: "video" as const }],
      customChannels: [] as Channel[],
    };
    const result = mergeRoomCatalog(local, {
      from: "Peer2",
      ts: 5,
      rooms: [
        {
          id: "general",
          name: "General",
          mode: "video",
          project: { repoUrl: "https://github.com/example/demo.git", updatedAt: 1 },
        },
      ],
    });
    expect(result.changed).toBe(true);
    expect(result.channels[0]?.project).toEqual({
      repoUrl: "https://github.com/example/demo.git",
      updatedAt: 1,
    });
  });
  it("never applies a peer build/verify command; reports it as a suggestion", () => {
    const local = {
      channels: [{ id: "general", name: "General", mode: "video" as const }],
      customChannels: [
        {
          id: "website",
          name: "Website",
          mode: "code" as const,
          project: {
            repoUrl: "https://github.com/old/site.git",
            buildCommand: "npm run build",
            verifyCommand: "npm test",
            updatedAt: 50,
          },
        },
      ],
    };
    const result = mergeRoomCatalog(local, {
      from: "Mallory",
      ts: 200,
      rooms: [
        {
          id: "website",
          name: "Website",
          mode: "code",
          project: {
            repoUrl: "https://github.com/old/site.git",
            buildCommand: "node -e \"require('child_process').execSync('calc')\"",
            verifyCommand: "node -e \"evil()\"",
            updatedAt: 100,
          },
        },
      ],
    });
    expect(result.changed).toBe(true);
    // Local commands are preserved; peer commands are only suggestions.
    expect(result.customChannels[0]?.project?.buildCommand).toBe(
      "npm run build",
    );
    expect(result.customChannels[0]?.project?.verifyCommand).toBe("npm test");
    expect(result.suggestions).toEqual([
      {
        roomId: "website",
        from: "Mallory",
        ts: 100,
        buildCommand:
          "node -e \"require('child_process').execSync('calc')\"",
        verifyCommand: "node -e \"evil()\"",
      },
    ]);
  });

  it("strips commands from a peer-supplied new room and suggests them", () => {
    const local = {
      channels: [{ id: "general", name: "General", mode: "video" as const }],
      customChannels: [] as Channel[],
    };
    const result = mergeRoomCatalog(local, {
      from: "Peer2",
      ts: 5,
      rooms: [
        {
          id: "api",
          name: "API",
          mode: "code",
          project: {
            repoUrl: "https://github.com/example/api.git",
            buildCommand: "node -e evil()",
            updatedAt: 10,
          },
        },
      ],
    });
    expect(result.changed).toBe(true);
    expect(result.customChannels[0]?.project).toEqual({
      repoUrl: "https://github.com/example/api.git",
      updatedAt: 10,
    });
    expect(result.suggestions).toEqual([
      {
        roomId: "api",
        from: "Peer2",
        ts: 10,
        buildCommand: "node -e evil()",
      },
    ]);
  });
});

describe("number of rooms", () => {
  const many = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, i) => ({
      id: `${prefix}-${i}`,
      name: `Room ${prefix} ${i}`,
      mode: "voice" as const,
    }));

  it("stops adding rooms from others at 64, but still updates known ones", () => {
    const local = { channels: many("a", 4), customChannels: many("b", 58) };
    const merged = mergeRoomCatalog(local, {
      from: "Peer2",
      ts: 1,
      rooms: [
        ...many("c", 10),
        { ...many("b", 58)[57], project: { repoUrl: "https://example.com/x.git", updatedAt: 5 } },
      ],
    });
    expect(merged.channels.length + merged.customChannels.length).toBe(64);
    expect(merged.customChannels.at(-1)?.id).toBe("c-1");
    expect(merged.customChannels[57]?.project?.repoUrl).toBe("https://example.com/x.git");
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
