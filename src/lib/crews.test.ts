import { describe, expect, it } from "vitest";
import { config, type Channel } from "../config";
import {
  CREWS_KEY,
  LAST_CHANNEL_KEY,
  canRotateCrewCredentials,
  createCrew,
  crewFromInvite,
  decodeCrewInvite,
  encodeCrewInvite,
  findCrewByRoomPassword,
  isLegacyDefaultVoiceChannel,
  loadCrews,
  loadLastChannelId,
  clearLastChannelId,
  parseCrewDeepLink,
  removeCrew,
  saveLastChannelId,
  resolveActiveCrew,
  rotateCrewCredentials,
  saveActiveCrewId,
  saveCrews,
  upsertCrew,
  type Crew,
  type CrewStorage,
} from "./crews";
import { CHAT_HISTORY_KEY } from "./chatHistory";

function fakeStorage(initial: Record<string, string> = {}): CrewStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe("createCrew", () => {
  it("generates an unguessable room/password with default channels", () => {
    const crew = createCrew("Game Night", []);
    expect(crew.name).toBe("Game Night");
    expect(crew.room).toMatch(/^crew-game-night-[a-z0-9]{6}$/);
    expect(crew.password.length).toBeGreaterThanOrEqual(16);
    expect(crew.channels).toEqual([
      { id: "general", name: "General", mode: "video" },
      { id: "hangout", name: "Hangout", mode: "video" },
      { id: "afk", name: "AFK", mode: "idle" },
    ]);
    expect(crew.owned).toBe(true);
    expect(canRotateCrewCredentials(crew)).toBe(true);
    const other = createCrew("Game Night", [crew.id]);
    expect(other.id).not.toBe(crew.id);
    expect(other.room).not.toBe(crew.room);
    expect(other.password).not.toBe(crew.password);
  });

  it("falls back to a default name", () => {
    expect(createCrew("   ").name).toBe("My Crew");
  });
});

describe("crew invite codes", () => {
  const crew: Crew = {
    id: "crew-local1",
    name: "Game Night",
    room: "crew-game-night-abc123",
    password: "s3cret-password-value",
    channels: [
      { id: "general", name: "General", mode: "video" },
      { id: "voice", name: "Voice", mode: "voice" },
    ],
    customChannels: [{ id: "movies", name: "Movies", mode: "video" }],
  };

  it("round-trips through encode/decode", () => {
    const code = encodeCrewInvite(crew);
    expect(code.startsWith("crew1.")).toBe(true);
    const payload = decodeCrewInvite(code);
    expect(payload).toMatchObject({
      name: "Game Night",
      room: "crew-game-night-abc123",
      password: "s3cret-password-value",
    });
    // Legacy default Voice is dropped when decoding old invites.
    expect(payload?.channels?.map((c) => c.id)).toEqual(["general", "movies"]);
  });

  it("decodes an app #/join/ link", () => {
    const code = encodeCrewInvite(crew);
    const payload = decodeCrewInvite(`http://localhost:5173/#/join/${code}`);
    expect(payload?.room).toBe(crew.room);
    expect(payload?.password).toBe(crew.password);
  });

  it("decodes a direct vdo.ninja link", () => {
    const link = `https://vdo.ninja/?room=${crew.room}&password=${crew.password}&group=general`;
    const payload = decodeCrewInvite(link);
    expect(payload?.room).toBe(crew.room);
    expect(payload?.password).toBe(crew.password);
  });

  it("rejects junk", () => {
    expect(decodeCrewInvite("")).toBeNull();
    expect(decodeCrewInvite("hello there")).toBeNull();
    expect(decodeCrewInvite("crew1.not-base64!!")).toBeNull();
  });

  it("round-trips a project descriptor through encode/decode", () => {
    const withProject: Crew = {
      ...crew,
      project: {
        repoUrl: "https://github.com/example/demo.git",
        defaultBranch: "main",
      },
    };
    const payload = decodeCrewInvite(encodeCrewInvite(withProject));
    expect(payload?.project).toEqual({
      repoUrl: "https://github.com/example/demo.git",
      defaultBranch: "main",
    });
    expect(crewFromInvite(payload!)?.project).toEqual(payload?.project);
  });

  it("accepts scp-like git URLs and drops invalid project fields", () => {
    const scp: Crew = {
      ...crew,
      project: { repoUrl: "git@github.com:example/demo.git" },
    };
    expect(decodeCrewInvite(encodeCrewInvite(scp))?.project).toEqual({
      repoUrl: "git@github.com:example/demo.git",
    });

    const creds: Crew = {
      ...crew,
      project: {
        repoUrl: "https://user:pass@github.com/example/demo.git",
        defaultBranch: "bad branch!",
      },
    };
    expect(decodeCrewInvite(encodeCrewInvite(creds))?.project).toBeUndefined();
  });

  it("adopts a project descriptor on upsert only when locally absent", () => {
    const incoming = crewFromInvite(
      decodeCrewInvite(
        encodeCrewInvite({
          ...crew,
          project: { repoUrl: "https://github.com/example/demo.git" },
        }),
      )!,
      [],
    );
    const first = upsertCrew([crew], incoming);
    expect(first.crew.project?.repoUrl).toBe(
      "https://github.com/example/demo.git",
    );

    const localWins = upsertCrew([first.crew], {
      ...incoming,
      project: { repoUrl: "https://github.com/other/repo.git" },
    });
    expect(localWins.crew.project?.repoUrl).toBe(
      "https://github.com/example/demo.git",
    );
  });

  it("builds a crew from an invite with a fresh local id", () => {
    const payload = decodeCrewInvite(encodeCrewInvite(crew))!;
    const joined = crewFromInvite(payload, [crew.id]);
    expect(joined.id).not.toBe(crew.id);
    expect(joined.room).toBe(crew.room);
    expect(joined.customChannels).toEqual([]);
    expect(joined.owned).toBe(false);
    expect(canRotateCrewCredentials(joined)).toBe(false);
  });
});

describe("crew list storage", () => {
  it("saves and loads crews", () => {
    const storage = fakeStorage();
    const crew = createCrew("Alpha", []);
    saveCrews([crew], storage);
    expect(loadCrews(storage)).toEqual([crew]);
  });

  it("migrates the legacy single-server setup into a builtin crew", () => {
    const storage = fakeStorage({
      "crew.customChannels.v1": JSON.stringify([
        { id: "movies", name: "Movies", mode: "video" },
      ]),
      [CHAT_HISTORY_KEY]: JSON.stringify({
        general: [{ id: 1, text: "hi", from: "Sam", self: false, time: 1 }],
      }),
    });
    const crews = loadCrews(storage);
    if (!config.vdoRoom || !config.vdoPassword) {
      // Generic/unconfigured build: no builtin to migrate.
      expect(crews).toEqual([]);
      return;
    }
    expect(crews).toHaveLength(1);
    expect(crews[0]?.builtin).toBe(true);
    expect(crews[0]?.room).toBe(config.vdoRoom);
    expect(crews[0]?.customChannels.map((c) => c.id)).toEqual(["movies"]);
    const history = JSON.parse(storage.getItem(CHAT_HISTORY_KEY) ?? "{}") as Record<
      string,
      unknown
    >;
    expect(Object.keys(history)).toEqual(["builtin:general"]);
    // Migration is persisted: second load reads the crews key.
    expect(loadCrews(storage)).toEqual(crews);
    expect(storage.getItem(CREWS_KEY)).toContain("builtin");
  });

  it("resolves the active crew by stored id, then builtin, then first", () => {
    const storage = fakeStorage();
    const a = createCrew("A", []);
    const b = createCrew("B", [a.id]);
    const crews = [a, b];
    expect(resolveActiveCrew(crews, storage)?.id).toBe(a.id);
    saveActiveCrewId(b.id, storage);
    expect(resolveActiveCrew(crews, storage)?.id).toBe(b.id);
    expect(resolveActiveCrew([], storage)).toBeNull();
  });

  it("dedupes joins by room+password", () => {
    const first = createCrew("One", []);
    const dupe: Crew = { ...createCrew("One again", []), room: first.room, password: first.password };
    const { crews, crew } = upsertCrew([first], dupe);
    expect(crew.id).toBe(first.id);
    expect(crews).toHaveLength(1);
    expect(findCrewByRoomPassword(crews, first.room, first.password)?.id).toBe(first.id);
  });

  it("cycles room+password on rotation, preserving the crew", () => {
    const crew: Crew = {
      ...createCrew("Game Night", []),
      customChannels: [{ id: "movies", name: "Movies", mode: "video" }],
    };
    const rotated = rotateCrewCredentials(crew);
    expect(rotated.id).toBe(crew.id);
    expect(rotated.name).toBe(crew.name);
    expect(rotated.channels).toEqual(crew.channels);
    expect(rotated.customChannels).toEqual(crew.customChannels);
    expect(rotated.room).not.toBe(crew.room);
    expect(rotated.room).toMatch(/^crew-game-night-[a-z0-9]{6}$/);
    expect(rotated.password).not.toBe(crew.password);
    expect(rotated.password.length).toBeGreaterThanOrEqual(16);
    expect(rotated.owned).toBe(true);

    const again = rotateCrewCredentials(rotated);
    expect(again.room).not.toBe(rotated.room);
    expect(again.password).not.toBe(rotated.password);
  });

  it("records joined crews as not owned across storage round-trips", () => {
    const storage = fakeStorage();
    const joined: Crew = {
      ...createCrew("Elsewhere", []),
      owned: false,
    };
    saveCrews([joined], storage);
    const [loaded] = loadCrews(storage);
    expect(loaded?.owned).toBe(false);
    expect(loaded && canRotateCrewCredentials(loaded)).toBe(false);
  });

  it("removes crews", () => {
    const a = createCrew("A", []);
    const b = createCrew("B", [a.id]);
    expect(removeCrew([a, b], a.id)).toEqual([b]);
  });
});

describe("last channel per crew", () => {
  it("saves, loads, and clears per crew", () => {
    const storage = fakeStorage();
    expect(loadLastChannelId("crew-a", storage)).toBeNull();
    saveLastChannelId("crew-a", "voice", storage);
    saveLastChannelId("crew-b", "general", storage);
    expect(loadLastChannelId("crew-a", storage)).toBe("voice");
    expect(loadLastChannelId("crew-b", storage)).toBe("general");
    saveLastChannelId("crew-a", "hangout", storage);
    expect(loadLastChannelId("crew-a", storage)).toBe("hangout");
    clearLastChannelId("crew-a", storage);
    expect(loadLastChannelId("crew-a", storage)).toBeNull();
    expect(loadLastChannelId("crew-b", storage)).toBe("general");
  });

  it("tolerates corrupt storage", () => {
    const storage = fakeStorage({ "crew.lastChannel.v1": "{nope" });
    expect(loadLastChannelId("crew-a", storage)).toBeNull();
    const storage2 = fakeStorage({
      "crew.lastChannel.v1": JSON.stringify({ "crew-a": 42, "crew-b": "voice" }),
    });
    expect(loadLastChannelId("crew-a", storage2)).toBeNull();
    expect(loadLastChannelId("crew-b", storage2)).toBe("voice");
  });
});

describe("upsertCrew channel merge", () => {
  it("appends invite-only channels, preserving local order and customs", () => {
    const local: Crew = {
      ...createCrew("Local Name", []),
      channels: [
        { id: "general", name: "General", mode: "video" },
        { id: "voice", name: "Voice", mode: "voice" },
      ],
      customChannels: [{ id: "movies", name: "Movies", mode: "video" }],
      owned: true,
    };
    const incoming: Crew = {
      ...createCrew("Invite Name", []),
      room: local.room,
      password: local.password,
      owned: false,
      channels: [
        { id: "general", name: "General", mode: "video" },
        { id: "voice", name: "Voice", mode: "voice" },
        { id: "ai-chat", name: "AI-chat", mode: "voice" },
        { id: "movies", name: "Movies (invite copy)", mode: "voice" },
      ],
    };
    const { crews, crew } = upsertCrew([local], incoming);
    expect(crews).toHaveLength(1);
    expect(crew.id).toBe(local.id);
    expect(crew.name).toBe("Local Name");
    expect(crew.owned).toBe(true);
    expect(crew.channels).toEqual([
      { id: "general", name: "General", mode: "video" },
      { id: "voice", name: "Voice", mode: "voice" },
      { id: "ai-chat", name: "AI-chat", mode: "voice" },
    ]);
    expect(crew.customChannels).toEqual(local.customChannels);
  });

  it("returns the existing crew unchanged when the invite adds nothing", () => {
    const first = createCrew("One", []);
    const dupe: Crew = {
      ...createCrew("One again", []),
      room: first.room,
      password: first.password,
    };
    const { crews, crew } = upsertCrew([first], dupe);
    expect(crews).toEqual([first]);
    expect(crew).toBe(first);
  });
});

describe("legacy default Voice room migration", () => {
  const defaultThree: Channel[] = [
    { id: "general", name: "General", mode: "video" },
    { id: "hangout", name: "Hangout", mode: "video" },
    { id: "afk", name: "AFK", mode: "idle" },
  ];
  const legacyFour: Channel[] = [
    { id: "general", name: "General", mode: "video" },
    { id: "hangout", name: "Hangout", mode: "video" },
    { id: "voice", name: "Voice", mode: "voice" },
    { id: "afk", name: "AFK", mode: "idle" },
  ];
  function legacyRecord(overrides: Record<string, unknown> = {}) {
    return {
      id: "crew-legacy",
      name: "Legacy Crew",
      room: "crew-legacy-abc123",
      password: "s3cret-password-value",
      owned: true,
      channels: legacyFour,
      customChannels: [],
      ...overrides,
    };
  }

  it("recognizes only the exact legacy default Voice shape", () => {
    expect(
      isLegacyDefaultVoiceChannel({ id: "voice", name: "Voice", mode: "voice" }),
    ).toBe(true);
    expect(
      isLegacyDefaultVoiceChannel({
        id: "voice",
        name: "Voice",
        mode: "voice",
        preset: "game-night",
      }),
    ).toBe(false);
    expect(
      isLegacyDefaultVoiceChannel({ id: "voice", name: "Voice Chat", mode: "voice" }),
    ).toBe(false);
    expect(
      isLegacyDefaultVoiceChannel({ id: "voice", name: "Voice", mode: "video" }),
    ).toBe(false);
    expect(
      isLegacyDefaultVoiceChannel({ id: "voice-2", name: "Voice", mode: "voice" }),
    ).toBe(false);
  });

  it("drops legacy default Voice from existing crews and keeps General/Hangout/AFK", () => {
    const storage = fakeStorage({
      [CREWS_KEY]: JSON.stringify([legacyRecord()]),
    });
    const [crew] = loadCrews(storage);
    expect(crew?.channels).toEqual(defaultThree);
    expect(crew?.channels.some((c) => c.id === "voice")).toBe(false);
  });

  it("is idempotent across repeated loads", () => {
    const storage = fakeStorage({
      [CREWS_KEY]: JSON.stringify([legacyRecord()]),
    });
    const first = loadCrews(storage);
    const savedAfterFirst = storage.getItem(CREWS_KEY);
    const second = loadCrews(storage);
    expect(second).toEqual(first);
    expect(storage.getItem(CREWS_KEY)).toBe(savedAfterFirst);
    expect(JSON.parse(savedAfterFirst ?? "[]")).toEqual(first);
  });

  it("preserves customChannels named voice with the legacy shape", () => {
    const customVoice = { id: "voice", name: "Voice", mode: "voice" };
    const storage = fakeStorage({
      [CREWS_KEY]: JSON.stringify([
        legacyRecord({ customChannels: [customVoice] }),
      ]),
    });
    const [crew] = loadCrews(storage);
    expect(crew?.channels).toEqual(defaultThree);
    expect(crew?.customChannels).toEqual([customVoice]);
  });

  it("preserves renamed or modified voice channels", () => {
    const modified = [
      { id: "general", name: "General", mode: "video" },
      { id: "voice", name: "Voice Chat", mode: "voice" },
      { id: "voice-video", name: "Voice", mode: "video" },
      { id: "voice-chat", name: "Voice", mode: "voice" },
      { id: "afk", name: "AFK", mode: "idle" },
    ];
    const storage = fakeStorage({
      [CREWS_KEY]: JSON.stringify([
        legacyRecord({ channels: modified }),
      ]),
    });
    expect(loadCrews(storage)[0]?.channels).toEqual(modified);

    const presetVoice = [
      { id: "general", name: "General", mode: "video" },
      {
        id: "voice",
        name: "Voice",
        mode: "voice",
        preset: "game-night",
      },
      { id: "afk", name: "AFK", mode: "idle" },
    ];
    const presetStorage = fakeStorage({
      [CREWS_KEY]: JSON.stringify([
        legacyRecord({ channels: presetVoice }),
      ]),
    });
    expect(loadCrews(presetStorage)[0]?.channels).toEqual(presetVoice);
  });

  it("drops legacy Voice from old invite payloads when joining", () => {
    const oldInvite: Crew = {
      id: "crew-old",
      name: "Old Crew",
      room: "crew-old-abc123",
      password: "s3cret-password-value",
      channels: legacyFour,
      customChannels: [{ id: "movies", name: "Movies", mode: "video" }],
    };
    const payload = decodeCrewInvite(encodeCrewInvite(oldInvite));
    expect(payload?.channels?.map((c) => c.id)).toEqual([
      "general",
      "hangout",
      "afk",
      "movies",
    ]);
    const joined = crewFromInvite(payload!, [oldInvite.id]);
    expect(joined.channels).toEqual([
      ...defaultThree,
      { id: "movies", name: "Movies", mode: "video" },
    ]);
    expect(joined.channels.some((c) => isLegacyDefaultVoiceChannel(c))).toBe(
      false,
    );
  });

  it("falls back to the three defaults when an old invite only had Voice", () => {
    const payload = decodeCrewInvite(
      encodeCrewInvite({
        id: "crew-old",
        name: "Old Crew",
        room: "crew-old-abc123",
        password: "s3cret-password-value",
        channels: [{ id: "voice", name: "Voice", mode: "voice" }],
        customChannels: [],
      }),
    );
    expect(payload?.channels).toBeUndefined();
    expect(crewFromInvite(payload!, []).channels).toEqual(defaultThree);
  });

  it("preserves truly custom voice rooms from invites", () => {
    const payload = decodeCrewInvite(
      JSON.stringify({
        v: 1,
        name: "VoiceCrew",
        room: "crew-voice-abc123",
        password: "s3cret-password-value",
        channels: [
          { id: "general", name: "General", mode: "video" },
          { id: "voice-chat", name: "VoiceChat", mode: "voice" },
          { id: "hangout", name: "Hangout", mode: "voice", preset: "game-night" },
        ],
      }),
    );
    expect(payload?.channels?.map((c) => c.id)).toEqual([
      "general",
      "voice-chat",
      "hangout",
    ]);
    expect(crewFromInvite(payload!, []).channels).toEqual([
      { id: "general", name: "General", mode: "video" },
      { id: "voice-chat", name: "VoiceChat", mode: "voice" },
      { id: "hangout", name: "Hangout", mode: "voice", preset: "game-night" },
    ]);
  });

  it("persists migrated crews back to storage", () => {
    const storage = fakeStorage({
      [CREWS_KEY]: JSON.stringify([legacyRecord()]),
    });
    expect(storage.getItem(CREWS_KEY)).toContain('"voice"');
    const crews = loadCrews(storage);
    const saved = storage.getItem(CREWS_KEY);
    expect(saved).toBe(JSON.stringify(crews));
    const stored = JSON.parse(saved ?? "[]") as Crew[];
    expect(stored[0]?.channels).toEqual(defaultThree);
    expect(saved).not.toContain('"name":"Voice"');
  });

  it("migrates remembered lastChannel voice to hangout for migrated crews", () => {
    const storage = fakeStorage({
      [CREWS_KEY]: JSON.stringify([legacyRecord()]),
      [LAST_CHANNEL_KEY]: JSON.stringify({ "crew-legacy": "voice" }),
    });
    loadCrews(storage);
    expect(loadLastChannelId("crew-legacy", storage)).toBe("hangout");
    expect(
      JSON.parse(storage.getItem(LAST_CHANNEL_KEY) ?? "{}"),
    ).toEqual({ "crew-legacy": "hangout" });

    // A crew without the legacy default Voice keeps its remembered value.
    const untouched = fakeStorage({
      [CREWS_KEY]: JSON.stringify([
        legacyRecord({ id: "crew-new", channels: defaultThree }),
      ]),
      [LAST_CHANNEL_KEY]: JSON.stringify({ "crew-new": "voice" }),
    });
    loadCrews(untouched);
    expect(loadLastChannelId("crew-new", untouched)).toBe("voice");
  });

  it("does not append legacy default Voice from an old invite during upsert", () => {
    const existing = createCrew("Current Crew", []);
    expect(existing.channels).toEqual(defaultThree);
    const incoming: Crew = {
      ...createCrew("Old Invite", [existing.id]),
      room: existing.room,
      password: existing.password,
      owned: false,
      channels: [
        ...legacyFour,
        { id: "ai-chat", name: "AI-chat", mode: "voice" as const },
      ],
    };
    const { crew } = upsertCrew([existing], incoming);
    expect(crew.channels).toEqual([
      ...defaultThree,
      { id: "ai-chat", name: "AI-chat", mode: "voice" },
    ]);
    expect(crew.channels.some((c) => isLegacyDefaultVoiceChannel(c))).toBe(
      false,
    );
  });
});

describe("parseCrewDeepLink", () => {
  const code = "crew1.eyJuYW1lIjoiYSIsInJvb20iOiJyIiwicGFzc3dvcmQiOiJwIn0";

  it("accepts exactly crew://join/<code>", () => {
    expect(parseCrewDeepLink(`crew://join/${code}`)).toBe(code);
  });

  it("rejects everything else", () => {
    expect(parseCrewDeepLink("")).toBeNull();
    expect(parseCrewDeepLink(`https://example.com/join/${code}`)).toBeNull();
    expect(parseCrewDeepLink(`crew://join/`)).toBeNull();
    expect(parseCrewDeepLink(`crew://join/${code}/extra`)).toBeNull();
    expect(parseCrewDeepLink(`crew://join/${code}/`)).toBeNull();
    expect(parseCrewDeepLink(`crew://join/${code}?x=1`)).toBeNull();
    expect(parseCrewDeepLink(`crew://join/${code}#frag`)).toBeNull();
    expect(parseCrewDeepLink(`crew://other/${code}`)).toBeNull();
    expect(parseCrewDeepLink(`crew://join/notacode`)).toBeNull();
    expect(parseCrewDeepLink(`crew://join/crew1.`)).toBeNull();
    expect(parseCrewDeepLink(`crew://join/${code} `)).toBeNull();
    expect(parseCrewDeepLink("x".repeat(4097))).toBeNull();
    expect(parseCrewDeepLink(`crew://join/${code}${"a".repeat(4096)}`)).toBeNull();
  });
});

describe("per-room project config", () => {
  it("round-trips per-room projects through invites and storage", () => {
    const crew: Crew = {
      id: "crew-code",
      name: "Code Crew",
      room: "crew-code-abc123",
      password: "s3cret-password-value",
      channels: [
        { id: "general", name: "General", mode: "video" },
        {
          id: "web",
          name: "Web",
          mode: "code",
          project: {
            repoUrl: "https://github.com/example/web.git",
            defaultBranch: "main",
            buildCommand: "npm run build",
            outputDir: "dist",
            verifyCommand: "npm test",
            updatedAt: 100,
          },
        },
      ],
      customChannels: [
        {
          id: "api",
          name: "API",
          mode: "code",
          project: {
            repoUrl: "git@github.com:example/api.git",
            updatedAt: 200,
          },
        },
      ],
    };
    const payload = decodeCrewInvite(encodeCrewInvite(crew));
    expect(payload?.channels?.find((c) => c.id === "web")?.project).toEqual(
      crew.channels[1]?.project,
    );
    expect(payload?.channels?.find((c) => c.id === "api")?.project).toEqual(
      crew.customChannels[0]?.project,
    );
    const joined = crewFromInvite(payload!, []);
    expect(joined.channels.find((c) => c.id === "web")?.project).toEqual(
      crew.channels[1]?.project,
    );

    const storage = fakeStorage();
    saveCrews([crew], storage);
    expect(loadCrews(storage)[0]?.channels[1]?.project).toEqual(
      crew.channels[1]?.project,
    );
  });

  it("round-trips room presets through storage and invites and drops invalid ones", () => {
    const crew: Crew = {
      id: "crew-presets",
      name: "Preset Crew",
      room: "crew-presets-abc123",
      password: "s3cret-password-value",
      channels: [
        { id: "general", name: "General", mode: "video" },
        {
          id: "game-night",
          name: "Game Night",
          mode: "voice",
          preset: "game-night",
        },
      ],
      customChannels: [
        {
          id: "build-room",
          name: "Build Room",
          mode: "code",
          preset: "build-room",
        },
      ],
    };
    const payload = decodeCrewInvite(encodeCrewInvite(crew));
    expect(payload?.channels?.find((c) => c.id === "game-night")?.preset).toBe(
      "game-night",
    );
    expect(payload?.channels?.find((c) => c.id === "build-room")?.preset).toBe(
      "build-room",
    );
    const joined = crewFromInvite(payload!, []);
    expect(joined.channels.find((c) => c.id === "game-night")?.preset).toBe(
      "game-night",
    );

    const storage = fakeStorage();
    saveCrews([crew], storage);
    const loaded = loadCrews(storage)[0];
    expect(loaded?.channels.find((c) => c.id === "game-night")?.preset).toBe(
      "game-night",
    );
    expect(
      loaded?.customChannels.find((c) => c.id === "build-room")?.preset,
    ).toBe("build-room");

    // Invalid preset drops but the room itself stays valid; missing preset is fine.
    const stored = fakeStorage({
      [CREWS_KEY]: JSON.stringify([
        {
          ...crew,
          channels: [
            {
              id: "game-night",
              name: "Game Night",
              mode: "voice",
              preset: "custom",
            },
            { id: "hangout", name: "Hangout", mode: "video" },
          ],
          customChannels: [],
        },
      ]),
    });
    const sanitized = loadCrews(stored)[0];
    expect(sanitized?.channels).toEqual([
      { id: "game-night", name: "Game Night", mode: "voice" },
      { id: "hangout", name: "Hangout", mode: "video" },
    ]);
  });

  it("drops malformed per-room project fields but keeps the room", () => {
    const crew: Crew = {
      id: "crew-code",
      name: "Code Crew",
      room: "crew-code-abc123",
      password: "s3cret-password-value",
      channels: [
        {
          id: "web",
          name: "Web",
          mode: "code",
          project: {
            repoUrl: "https://user:pass@github.com/example/web.git",
            defaultBranch: "bad branch!",
            buildCommand: "npm run\nbuild",
            outputDir: "../escape",
          },
        },
      ],
      customChannels: [],
    };
    const payload = decodeCrewInvite(encodeCrewInvite(crew));
    expect(payload?.channels).toEqual([
      { id: "web", name: "Web", mode: "code" },
    ]);
  });
});
