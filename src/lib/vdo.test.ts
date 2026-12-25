import { describe, expect, it } from "vitest";
import type { Channel } from "../config";
import {
  VdoPeerTracker,
  isListedPeer,
  type VdoChatMessage,
  ROOM_RECEIVE_KBPS,
  VIDEO_QUALITIES,
  buildPresenceUrl,
  buildStandaloneVdoLink,
  buildVdoThemeCss,
  buildVdoUrl,
  parsePresenceAgentGroups,
  parsePresenceCameraVideoCounts,
  parseChatLabel,
  parsePresenceCounts,
  parsePresenceScreenStreams,
  isLegacyScreenShareInGroup,
  isScreenStreamActive,
  isAgentGuest,
  agentVoiceLabel,
  isAgentVoiceLabel,
  isScreenShareLabel,
  screenShareLabel,
  buildObsShareUrl,
  buildScreenShareUrl,
  parsePresenceStreamGroups,
  parsePresenceStreamVideo,
  parsePresenceVideoCounts,
  createVdoBridgeForTransport,
  vdoDeviceIndex,
  type VdoPeer,
  type VdoDevice,
} from "./vdo";

const video: Channel = { id: "general", name: "General", mode: "video" };
const voice: Channel = { id: "afk", name: "AFK", mode: "voice" };
const idle: Channel = { id: "afk", name: "AFK", mode: "idle" };

describe("buildVdoUrl", () => {
  it("puts video channels on webcam with the channel as group", () => {
    const url = new URL(
      buildVdoUrl({ displayName: "Sam", channel: video }),
    );
    expect(url.origin).toBe("https://vdo.ninja");
    expect(url.searchParams.get("label")).toBe("Sam");
    expect(url.searchParams.get("group")).toBe("general");
    expect(url.searchParams.has("groupmode")).toBe(true);
    expect(url.searchParams.has("cleanoutput")).toBe(true);
    // Right-sized publish/receive caps for small tiles.
    expect(url.searchParams.get("quality")).toBe("1");
    expect(url.searchParams.get("maxframerate")).toBe("30");
    expect(url.searchParams.get("ovb")).toBe("1000");
    expect(url.searchParams.get("mvb")).toBe("1200");
    expect(url.searchParams.get("rbr")).toBe("1000");
    expect(url.searchParams.get("trb")).toBe(ROOM_RECEIVE_KBPS);
    // Full received resolution by default (forced view): no &scale=.
    expect(url.searchParams.has("scale")).toBe(false);
    expect(url.searchParams.has("autostart")).toBe(true);
    expect(url.searchParams.has("webcam")).toBe(true);
    expect(url.searchParams.has("videodevice")).toBe(false);
  });

  it("maps capture-quality tiers to VDO quality/bitrate params", () => {
    const hi = new URL(
      buildVdoUrl({ displayName: "Sam", channel: video, quality: "1080p" }),
    );
    expect(hi.searchParams.get("quality")).toBe("0");
    expect(hi.searchParams.get("ovb")).toBe("2500");

    const lo = new URL(
      buildVdoUrl({ displayName: "Sam", channel: video, quality: "360p" }),
    );
    expect(lo.searchParams.get("quality")).toBe("2");
    expect(lo.searchParams.get("ovb")).toBe("500");

    const scaled = new URL(
      buildVdoUrl({
        displayName: "Sam",
        channel: video,
        receiverScale: 80,
      }),
    );
    expect(scaled.searchParams.get("scale")).toBe("80");
  });

  it("asks for the same room budget as the presence page in every tier", () => {
    // The first director's trb replaces every guest's own value, so a
    // different number here would only look like it does something.
    const presence = new URL(buildPresenceUrl()).searchParams.get("trb");
    expect(presence).toBe(ROOM_RECEIVE_KBPS);
    for (const { id } of VIDEO_QUALITIES) {
      const url = new URL(
        buildVdoUrl({ displayName: "Sam", channel: video, quality: id }),
      );
      expect(url.searchParams.get("trb")).toBe(presence);
    }
  });

  it("splits the room budget into a full tile for two and small ones for four", () => {
    const budget = Number(ROOM_RECEIVE_KBPS);
    // Two people: the sender's own 720p limit (1000) still decides.
    expect(budget).toBeGreaterThanOrEqual(1000);
    // Three people: above 600, where VDO.Ninja halves the picture size.
    expect(Math.floor(budget / 2)).toBeGreaterThan(600);
    // Four people: about 400 each, and at least 350 (below that it shrinks more).
    expect(Math.floor(budget / 3)).toBeGreaterThanOrEqual(350);
    expect(Math.floor(budget / 3)).toBeLessThanOrEqual(420);
  });

  it("injects the Crew theme via base64css", () => {
    const url = new URL(
      buildVdoUrl({ displayName: "Sam", channel: video }),
    );
    expect(url.searchParams.has("showlabels")).toBe(true);
    const encoded = url.searchParams.get("base64css") ?? "";
    expect(encoded.length).toBeGreaterThan(100);
    const decoded = atob(encoded);
    expect(decoded).toContain(".video-label");
    expect(decoded).toContain("#3dba8c");
    expect(decoded).toContain("data-speaking");
    // Per-tile gradient overlays + numbered tile pills.
    expect(decoded).toContain("counter(crew-tile)");
    expect(decoded).toContain("linear-gradient");
    expect(decoded).toContain("nth-child(4n+2)");
    // Per-slot placeholder crows under the video tiles (cam-off shows them).
    expect(decoded.match(/data:image\/webp/g)).toHaveLength(4);
    expect(decoded).toContain("background-image:url(");
    expect(decoded).toContain("center/cover");
  });

  it("keeps the full stage URL under the nginx header limit", () => {
    const href = buildVdoUrl({
      displayName: "Sam",
      channel: video,
      audioDevice: "dev-123",
      videoDevice: "cam-9",
      audioFilters: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGain: true,
        noiseGate: true,
        compressor: true,
        limiter: true,
        proAudio: false,
      },
      aspectRatio: "landscape",
      faceCrop: true,
      startMuted: true,
    });
    expect(href.length).toBeLessThan(7500);
  });

  it("uses four native rows for the embedded video Stack and keeps the art out of the URL", () => {
    const url = new URL(buildVdoUrl({
      displayName: "Sam", channel: video, layout: "stack", cameraStack: true,
      audioDevice: "a".repeat(64), videoDevice: "b".repeat(64), camEnabled: false,
    }));
    expect(url.searchParams.get("rows")).toBe("4");
    expect(url.searchParams.get("style")).toBe("1");
    expect(url.searchParams.has("cover")).toBe(true);
    expect(url.searchParams.get("videodevice")).toBe("0");
    expect(url.href.length).toBeLessThan(4096);
    const css = atob(url.searchParams.get("base64css")!);
    expect(css).not.toContain("data:image");
    expect(css).not.toContain("grid-template");
    expect(css).not.toContain("#videosource");
    expect(new URL(buildVdoUrl({ displayName: "Sam", channel: video, layout: "grid" }))
      .searchParams.has("rows")).toBe(false);
  });

  it("sends the small themed base64css on desktop", () => {
    const g = globalThis as { window?: unknown };
    const prev = g.window;
    g.window = {
      crewDesktop: { isDesktop: true },
      location: { origin: "file://" },
    };
    try {
      const url = buildVdoUrl({ displayName: "Sam", channel: video });
      expect(url).toContain("base64css");
    } finally {
      if (prev === undefined) delete g.window;
      else g.window = prev;
    }
  });

  it("buildVdoThemeCss lays out tiles per preset", () => {
    expect(buildVdoThemeCss("green", false, "stack")).toContain(
      "grid-template-columns:minmax(0,1fr)",
    );
    expect(buildVdoThemeCss("green", false, "grid")).toContain(
      "repeat(2,minmax(0,1fr))",
    );
    expect(buildVdoThemeCss("green", false, "row")).toContain(
      "repeat(4,minmax(0,1fr))",
    );
    // Tiles: the hidden transport keeps the stack theme (unused
    // visually — the parent grid owns the layout in this preset).
    expect(buildVdoThemeCss("green", false, "tiles")).toContain(
      "grid-template-rows:repeat(4,minmax(0,1fr))",
    );
    // Stack stays at 4 fixed rows for 0-1 live holders (single camera sits
    // in row 1 over crow rows 2-4); 2+ holders switch to adaptive equal rows
    // via grid-auto-rows.
    expect(buildVdoThemeCss("green", false, "stack")).toContain(
      "#gridlayout:has(>.container_holder_video ~ .container_holder_video){grid-template-rows:none}",
    );
    expect(buildVdoThemeCss("green", false)).not.toContain("#gridlayout{display:grid");
  });

  it("hides the black self-preview track when the camera is off", () => {
    const camOffCss = buildVdoThemeCss("green", false, undefined, true);
    expect(camOffCss).toContain("#videosource{display:none");
    // The cam-off self holder must not steal a row from live remote cams.
    expect(camOffCss).toContain(
      "#container,#videosource{display:none!important}",
    );
    expect(buildVdoThemeCss("green", false)).not.toContain("#videosource");
    const url = new URL(
      buildVdoUrl({ displayName: "Sam", channel: video, camEnabled: false }),
    );
    expect(atob(url.searchParams.get("base64css") ?? "")).toContain(
      "#videosource",
    );
  });

  it("buildVdoThemeCss applies accent and light stage backgrounds", () => {
    const css = buildVdoThemeCss("ocean", true);
    expect(css).toContain("#4da3e8");
    // Light stage background is derived from the accent ramp.
    expect(css).not.toContain("#14211c");
    expect(css).toContain("data:image/webp");
  });

  it("screenshare join carries the autostart param instead of webcam", () => {
    const url = new URL(
      buildVdoUrl({
        displayName: "Sam",
        channel: video,
        camEnabled: false,
        screenshare: true,
      }),
    );
    expect(url.searchParams.has("screenshare")).toBe(true);
    expect(url.searchParams.has("push")).toBe(true);
    // Not forced into the cam-off videodevice=0 webcam path.
    expect(url.searchParams.has("videodevice")).toBe(false);

    const plain = new URL(buildVdoUrl({ displayName: "Sam", channel: video }));
    expect(plain.searchParams.has("screenshare")).toBe(false);
  });

  it("sets audiodevice only for a specific microphone", () => {
    const picked = new URL(
      buildVdoUrl({ displayName: "Sam", channel: video, audioDevice: "dev-123" }),
    );
    expect(picked.searchParams.get("audiodevice")).toBe("dev-123");
    expect(picked.searchParams.has("getloudness")).toBe(true);

    const plain = new URL(buildVdoUrl({ displayName: "Sam", channel: video }));
    expect(plain.searchParams.has("audiodevice")).toBe(false);
  });

  it("maps audio filter toggles to VDO params", () => {
    const base = { displayName: "Sam", channel: video };

    const defaults = new URL(
      buildVdoUrl({
        ...base,
        audioFilters: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGain: true,
          noiseGate: false,
          compressor: false,
          limiter: false,
          proAudio: false,
        },
      }),
    );
    expect(defaults.searchParams.has("echocancellation")).toBe(false);
    expect(defaults.searchParams.has("denoise")).toBe(false);
    expect(defaults.searchParams.has("autogain")).toBe(false);
    expect(defaults.searchParams.has("proaudio")).toBe(false);
    expect(defaults.searchParams.get("oab")).toBe("128");

    const off = new URL(
      buildVdoUrl({
        ...base,
        audioFilters: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGain: false,
          noiseGate: false,
          compressor: false,
          limiter: false,
          proAudio: false,
        },
      }),
    );
    expect(off.searchParams.get("echocancellation")).toBe("0");
    expect(off.searchParams.get("denoise")).toBe("0");
    expect(off.searchParams.get("autogain")).toBe("0");

    const pro = new URL(
      buildVdoUrl({
        ...base,
        audioFilters: {
          echoCancellation: false,
          noiseSuppression: true,
          autoGain: true,
          noiseGate: false,
          compressor: false,
          limiter: false,
          proAudio: true,
        },
      }),
    );
    expect(pro.searchParams.has("proaudio")).toBe(true);
    expect(pro.searchParams.has("echocancellation")).toBe(false);
    expect(pro.searchParams.has("oab")).toBe(false);
  });

  it("enables noise gate/compressor/limiter when asked", () => {
    const url = new URL(
      buildVdoUrl({
        displayName: "Sam",
        channel: video,
        audioFilters: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGain: true,
          noiseGate: true,
          compressor: true,
          limiter: true,
          proAudio: false,
        },
      }),
    );
    expect(url.searchParams.get("noisegate")).toBe("1");
    expect(url.searchParams.get("noisegatesettings")).toBe("10,25,3000");
    expect(url.searchParams.has("compressor")).toBe(true);
    expect(url.searchParams.has("limiter")).toBe(true);
    expect(url.searchParams.get("oab")).toBe("128");
  });

  it("forces camera off for voice channels", () => {
    const url = new URL(
      buildVdoUrl({ displayName: "Sam", channel: voice }),
    );
    expect(url.searchParams.get("group")).toBe("afk");
    expect(url.searchParams.get("videodevice")).toBe("0");
    // Autostart flags are required for mic-only publish, else VDO waits
    // on its pre-join screen; videodevice=0 keeps the camera off.
    expect(url.searchParams.has("webcam")).toBe(true);
    expect(url.searchParams.has("push")).toBe(true);
  });

  it("publishes camera in a voice channel only when explicitly enabled", () => {
    const on = new URL(
      buildVdoUrl({
        displayName: "Sam",
        channel: voice,
        camEnabled: true,
        videoDevice: "cam-9",
      }),
    );
    expect(on.searchParams.get("videodevice")).toBe("cam-9");
    expect(on.searchParams.has("webcam")).toBe(true);
    expect(on.searchParams.has("push")).toBe(false);

    const off = new URL(
      buildVdoUrl({ displayName: "Sam", channel: voice, camEnabled: false }),
    );
    expect(off.searchParams.get("videodevice")).toBe("0");
    expect(off.searchParams.has("push")).toBe(true);
  });
});

describe("publisher video crop", () => {
  it("sets aspectratio and autofacecrop when requested", () => {
    const url = new URL(
      buildVdoUrl({
        displayName: "Sam",
        channel: video,
        aspectRatio: "square",
        faceCrop: true,
      }),
    );
    expect(url.searchParams.get("aspectratio")).toBe("square");
    expect(url.searchParams.has("autofacecrop")).toBe(true);

    const plain = new URL(buildVdoUrl({ displayName: "Sam", channel: video }));
    expect(plain.searchParams.has("aspectratio")).toBe(false);
    expect(plain.searchParams.has("autofacecrop")).toBe(false);
  });
});

describe("camera selection", () => {
  it("sets videodevice for video channels, voice still forces 0", () => {
    const picked = new URL(
      buildVdoUrl({ displayName: "Sam", channel: video, videoDevice: "cam-9" }),
    );
    expect(picked.searchParams.get("videodevice")).toBe("cam-9");
    expect(picked.searchParams.has("webcam")).toBe(true);

    const voiceUrl = new URL(
      buildVdoUrl({ displayName: "Sam", channel: voice, videoDevice: "cam-9" }),
    );
    expect(voiceUrl.searchParams.get("videodevice")).toBe("0");
  });
});

describe("chat-first joins", () => {
  it("publishes no devices when mic/cam are not enabled yet", () => {
    const chatOnly = new URL(
      buildVdoUrl({
        displayName: "Sam",
        channel: video,
        micEnabled: false,
        camEnabled: false,
      }),
    );
    expect(chatOnly.searchParams.get("audiodevice")).toBe("0");
    expect(chatOnly.searchParams.get("videodevice")).toBe("0");
    expect(chatOnly.searchParams.has("push")).toBe(true);

    const camOnly = new URL(
      buildVdoUrl({
        displayName: "Sam",
        channel: video,
        micEnabled: false,
        camEnabled: true,
      }),
    );
    expect(camOnly.searchParams.get("audiodevice")).toBe("0");
    expect(camOnly.searchParams.has("videodevice")).toBe(false);
    expect(camOnly.searchParams.has("webcam")).toBe(true);
  });

  it("starts the guest muted when asked, with the mic on or off", () => {
    for (const micEnabled of [true, false]) {
      const url = new URL(
        buildVdoUrl({
          displayName: "Sam",
          channel: video,
          micEnabled,
          startMuted: true,
        }),
      );
      expect(url.searchParams.has("mute")).toBe(true);
    }
    // Links for people without the app must stay able to talk.
    expect(
      new URL(buildVdoUrl({ displayName: "Sam", channel: video })).searchParams
        .has("mute"),
    ).toBe(false);
    expect(
      new URL(buildStandaloneVdoLink({ channel: video })).searchParams.has("mute"),
    ).toBe(false);
  });

  it("stays media-off for voice channels too (auto-join privacy)", () => {
    // AppShell's joinChannel (manual, auto-join, and create-room joins)
    // always starts with micEnabled/camEnabled false.
    const url = new URL(
      buildVdoUrl({
        displayName: "Sam",
        channel: voice,
        micEnabled: false,
        camEnabled: false,
      }),
    );
    expect(url.searchParams.get("audiodevice")).toBe("0");
    expect(url.searchParams.get("videodevice")).toBe("0");
  });
});

describe("idle channels", () => {
  it("disables both devices but keeps autostart flags", () => {
    const url = new URL(
      buildVdoUrl({ displayName: "Sam", channel: idle, audioDevice: "some-mic" }),
    );
    expect(url.searchParams.get("videodevice")).toBe("0");
    expect(url.searchParams.get("audiodevice")).toBe("0");
    expect(url.searchParams.has("push")).toBe(true);
    expect(url.searchParams.has("webcam")).toBe(true);
    expect(url.searchParams.get("group")).toBe("afk");
  });

  it("never publishes media even when mic/cam are requested on", () => {
    const url = new URL(
      buildVdoUrl({
        displayName: "Sam",
        channel: idle,
        micEnabled: true,
        camEnabled: true,
      }),
    );
    expect(url.searchParams.get("videodevice")).toBe("0");
    expect(url.searchParams.get("audiodevice")).toBe("0");
  });
});

describe("buildStandaloneVdoLink", () => {
  it("is a direct vdo.ninja link without device/iframe params", () => {
    const url = new URL(buildStandaloneVdoLink({ channel: voice }));
    expect(url.origin).toBe("https://vdo.ninja");
    expect(url.searchParams.get("group")).toBe("afk");
    expect(url.searchParams.get("label")).toBe("Guest");
    expect(url.searchParams.get("videodevice")).toBe("0");
    expect(url.searchParams.has("push")).toBe(true);
    expect(url.searchParams.has("base64css")).toBe(true);
    expect(url.searchParams.has("audiodevice")).toBe(false);
    expect(url.searchParams.has("iframetarget")).toBe(false);
  });
});

describe("lobby joins", () => {
  it("omits the group param when groupJoin is false", () => {
    const lobby = new URL(
      buildVdoUrl({ displayName: "Sam", channel: video, groupJoin: false }),
    );
    expect(lobby.searchParams.has("group")).toBe(false);
    expect(lobby.searchParams.has("groupmode")).toBe(true);

    const grouped = new URL(buildVdoUrl({ displayName: "Sam", channel: video }));
    expect(grouped.searchParams.get("group")).toBe("general");
  });

  it("builds a director observer URL", () => {
    const url = new URL(buildPresenceUrl());
    expect(url.origin).toBe("https://vdo.ninja");
    expect(url.searchParams.has("director")).toBe(true);
    expect(url.searchParams.has("cleanoutput")).toBe(true);
    expect(url.searchParams.has("pauseinvisible")).toBe(true);
    expect(url.searchParams.get("trb")).toBe(ROOM_RECEIVE_KBPS);
    // The presence page keeps its claim on the room.
    expect(url.searchParams.has("noclaim")).toBe(false);
    // Reads getDetails only — never needs to pull anyone's audio.
    expect(url.searchParams.has("noaudio")).toBe(true);
    // Camera counts need the video state.
    expect(url.searchParams.has("novideo")).toBe(false);
    expect(url.searchParams.has("group")).toBe(false);
  });

  it("counts streams per group from getDetails", () => {
    expect(
      parsePresenceCounts({
        cib: "crew-presence",
        s1: { group: ["general"], label: "A" },
        s2: { group: ["general"], label: "B" },
        s3: { group: ["afk"], label: "C" },
        s4: { label: "no group" },
        s5: "junk",
      }),
    ).toEqual({ general: 2, afk: 1 });
  });

  it("counts streams with visible video per group from getDetails", () => {
    expect(
      parsePresenceVideoCounts({
        cib: "crew-presence",
        s1: { group: ["general"], label: "A", videoVisible: true },
        s2: { group: ["general"], label: "B", videoVisible: false },
        s3: { group: ["general", "afk"], label: "C", videoVisible: true },
        s4: { label: "no group", videoVisible: true },
        s5: "junk",
      }),
    ).toEqual({ general: 2, afk: 1 });
  });

  it("maps per-stream video presence from getDetails", () => {
    expect(
      parsePresenceStreamVideo({
        cib: "crew-presence",
        s1: { group: ["general"], label: "A", videoVisible: true },
        s2: { group: ["general"], label: "B", videoVisible: false },
        s3: { group: ["afk"], label: "C" },
        s4: "junk",
        s5: { videoVisible: "yes" },
      }),
    ).toEqual({ s1: true, s2: false, s3: false, s5: false });
    expect(parsePresenceStreamVideo({})).toEqual({});
  });

  it("maps streams and labels to groups from getDetails", () => {
    expect(
      parsePresenceStreamGroups({
        cib: "crew-presence",
        s1: { group: ["general"], label: "Sam" },
        s2: { group: ["ai-chat"], label: "Bot" },
        s3: { group: ["general", "ai-chat"], label: "Multi" },
        s4: { label: "no group" },
        s5: "junk",
        s6: { group: "general", label: "NotArray" },
      }),
    ).toEqual({
      byStream: {
        s1: ["general"],
        s2: ["ai-chat"],
        s3: ["general", "ai-chat"],
      },
      byLabel: {
        sam: ["general"],
        bot: ["ai-chat"],
        multi: ["general", "ai-chat"],
      },
    });
    expect(parsePresenceStreamGroups({})).toEqual({
      byStream: {},
      byLabel: {},
    });
  });
});

describe("per-crew room/password", () => {
  it("uses explicit room/password when given", () => {
    const url = new URL(
      buildVdoUrl({
        displayName: "Sam",
        channel: video,
        room: "crew-game-night-abc123",
        password: "pw-123",
      }),
    );
    expect(url.searchParams.get("room")).toBe("crew-game-night-abc123");
    expect(url.searchParams.get("password")).toBe("pw-123");

    const presence = new URL(
      buildPresenceUrl({ room: "crew-game-night-abc123", password: "pw-123" }),
    );
    expect(presence.searchParams.get("director")).toBe("crew-game-night-abc123");
    expect(presence.searchParams.get("password")).toBe("pw-123");

    const standalone = new URL(
      buildStandaloneVdoLink({
        channel: video,
        room: "crew-game-night-abc123",
        password: "pw-123",
      }),
    );
    expect(standalone.searchParams.get("room")).toBe("crew-game-night-abc123");
    expect(standalone.searchParams.get("password")).toBe("pw-123");
  });
});

describe("VdoPeerTracker", () => {
  it("tracks Stack cameras across mute, track and connection events", () => {
    const seen: VdoPeer[][] = [];
    const local: string[] = [];
    const tracker = new VdoPeerTracker({
      onCameraStream: (id) => local.push(id),
      onPeers: (peers) => seen.push(peers),
    });
    tracker.handle({ action: "push-video-track", streamID: "self" });
    expect(local).toEqual(["self"]);
    const peer = { UUID: "u1", streamID: "s1" };
    tracker.handle({ ...peer, action: "remote-video-mute-state", value: true });
    tracker.handle({ ...peer, action: "new-video-track-added", value: true });
    tracker.handle({ ...peer, action: "view-connection", value: true });
    expect(seen.at(-1)?.[0]?.videoOn).toBe(false);
    tracker.handle({ ...peer, action: "remote-video-mute-state", value: false });
    expect(seen.at(-1)?.[0]?.videoOn).toBe(true);
    tracker.handle({ ...peer, action: "push-connection", value: true });
    tracker.handle({ ...peer, action: "view-connection", value: false });
    expect(seen.at(-1)?.[0]?.videoOn).toBe(false);
    tracker.handle({ ...peer, action: "push-connection", value: false });
    expect(seen.at(-1)).toEqual([]);
  });

  it("forgets the old page's connections when the guest page reloads", () => {
    const seen: VdoPeer[][] = [];
    const tracker = new VdoPeerTracker({ onPeers: (p) => seen.push(p) });
    const join = (UUID: string, streamID: string) => {
      tracker.handle({ action: "view-connection", value: true, UUID, streamID });
      tracker.handle({
        action: "view-connection-info",
        value: { label: "Bob" },
        UUID,
        streamID,
      });
    };
    join("old", "s-old");
    const emitted = seen.length;
    // The old page's goodbye never arrives, so the list must not wait for it.
    tracker.reset();
    expect(seen).toHaveLength(emitted);
    join("new", "s-new");
    expect(seen.at(-1)?.map((p) => p.uuid)).toEqual(["new"]);
  });

  it("does not list view-only pages as people", () => {
    const base = { uuid: "u", connected: true };
    // A tile page: connected, but it has no name and sends nothing.
    expect(isListedPeer(base)).toBe(false);
    expect(isListedPeer({ ...base, label: "CrewPresence" })).toBe(false);
    expect(isListedPeer({ ...base, streamID: "s1" })).toBe(true);
    expect(isListedPeer({ ...base, label: "Alex" })).toBe(true);
  });

  it("tracks peers by UUID across view/push directions and labels", () => {
    const seen: VdoPeer[][] = [];
    const tracker = new VdoPeerTracker({ onPeers: (p) => seen.push(p) });

    tracker.handle({
      action: "view-connection",
      value: true,
      UUID: "u1",
      streamID: "s1",
    });
    tracker.handle({
      action: "view-connection-info",
      value: { label: "Alex" },
      UUID: "u1",
      streamID: "s1",
    });
    tracker.handle({ action: "push-connection", value: true, UUID: "u1" });

    expect(seen.at(-1)).toEqual([
      { uuid: "u1", streamID: "s1", label: "Alex", connected: true, watched: true },
    ]);

    // Still present while one direction remains up.
    tracker.handle({ action: "view-connection", value: false, UUID: "u1" });
    expect(seen.at(-1)).toHaveLength(1);

    // Gone once both directions close.
    tracker.handle({ action: "push-connection", value: false, UUID: "u1" });
    expect(seen.at(-1)).toEqual([]);
  });

  it("names the real connection with received data and agent jobs", () => {
    const data: unknown[] = [];
    const jobs: unknown[] = [];
    const tracker = new VdoPeerTracker({
      onPeerData: (uuid, received) => data.push([uuid, received]),
      onAgentJob: (job, uuid) => jobs.push([job.jobId, uuid]),
    });
    const crewVersion = { app: "1.24.0", compat: 1, UUID: "claimed" };
    tracker.handle({ dataReceived: { crewVersion }, UUID: "u1" });
    expect(data).toEqual([["u1", { crewVersion }]]);
    const crewAgentJob = {
      jobId: "job-1",
      from: "Ann",
      origin: "Ann",
      agent: "Nova",
      prompt: "hi",
      hops: 0,
      ts: 1,
      uuid: "claimed",
    };
    tracker.handle({ dataReceived: { crewAgentJob }, UUID: "u2" });
    tracker.handle({ dataReceived: { crewAgentJob } });
    expect(jobs).toEqual([
      ["job-1", "u2"],
      ["job-1", null],
    ]);
    // Without a connection there is nothing to bind data to.
    tracker.handle({ dataReceived: { crewVersion } });
    tracker.handle({ dataReceived: "text", UUID: "u3" });
    expect(data).toHaveLength(2);
  });

  it("fires onJoinedRoom for joined-room-complete", () => {
    let joined = false;
    const tracker = new VdoPeerTracker({
      onJoinedRoom: () => {
        joined = true;
      },
    });
    tracker.handle({ action: "joined-room-complete" });
    expect(joined).toBe(true);
  });

  it("parses loudness levels by streamID", () => {
    const seen: Record<string, number>[] = [];
    const tracker = new VdoPeerTracker({ onLevels: (l) => seen.push(l) });
    tracker.handle({
      action: "loudness",
      mode: "update",
      loudness: { streamA: 0.42, streamB: "0.1", bad: "nope" },
    });
    expect(seen).toEqual([{ streamA: 0.42, streamB: 0.1 }]);
  });

  it("parses getDeviceList replies (no action field)", () => {
    const seen: unknown[][] = [];
    const tracker = new VdoPeerTracker({
      onDevices: (d) => seen.push(d),
    });
    tracker.handle({
      cib: "crew-devices",
      deviceList: [
        { deviceId: "mic-1", kind: "audioinput", label: "Mic One" },
        { deviceId: "cam-1", kind: "videoinput", label: "Cam" },
        { kind: "audioinput", label: "missing id" },
        "nonsense",
      ],
    });
    expect(seen).toEqual([
      [
        { deviceId: "mic-1", kind: "audioinput", label: "Mic One" },
        { deviceId: "cam-1", kind: "videoinput", label: "Cam" },
      ],
    ]);
  });

  it("parses native VDO chat payloads (chat + gotChat copy)", () => {
    const seen: unknown[] = [];
    const tracker = new VdoPeerTracker({ onChat: (m) => seen.push(m) });
    tracker.handle({
      gotChat: {
        time: 1234,
        msg: "hello there",
        label: "<b><span class='chat_name'>Peer2</span>:</b> ",
        type: "recv",
      },
      chat: {
        time: 1234,
        msg: "hello there",
        label: "<b><span class='chat_name'>Peer2</span>:</b> ",
        type: "recv",
      },
    });
    expect(seen).toEqual([{ text: "hello there", from: "Peer2", time: 1234 }]);
  });

  it("limits the length of a native chat message and its name", () => {
    const seen: VdoChatMessage[] = [];
    const tracker = new VdoPeerTracker({ onChat: (m) => seen.push(m) });
    const say = (msg: string, name: string) =>
      tracker.handle({
        chat: { msg, label: `<b><span class='chat_name'>${name}</span>:</b> `, time: 1 },
        UUID: "u-1",
      });
    say("x".repeat(2_000_000), "Peer2");
    say("hi", "n".repeat(2_000_000));
    expect(seen.map((m) => m.text.length)).toEqual([8192, 2]);
    expect(seen.every((m) => m.from.length <= 80)).toBe(true);
    // Text like this made the name search very slow.
    expect(parseChatLabel("<".repeat(200_000))?.length ?? 0).toBeLessThanOrEqual(80);
  });

  it("parses crew chat over the sendData pipe", () => {
    const seen: unknown[] = [];
    const tracker = new VdoPeerTracker({ onChat: (m) => seen.push(m) });
    tracker.handle({
      dataReceived: { crewChat: { text: "via pipe", from: "Peer2" } },
      UUID: "u-1",
    });
    expect(seen).toEqual([
      { text: "via pipe", from: "Peer2", time: expect.any(Number), sender: "u-1" },
    ]);
  });

  it("forwards a valid crewChat uid and drops invalid uids", () => {
    const seen: VdoChatMessage[] = [];
    const tracker = new VdoPeerTracker({ onChat: (m) => seen.push(m) });
    tracker.handle({
      dataReceived: {
        crewChat: { text: "with uid", from: "Peer2", uid: "c-abc_123:xyz.9" },
      },
      UUID: "u-1",
    });
    tracker.handle({
      dataReceived: {
        crewChat: { text: "bad uid", from: "Peer2", uid: "not a uid!" },
      },
      UUID: "u-1",
    });
    tracker.handle({
      dataReceived: {
        crewChat: { text: "too long", from: "Peer2", uid: "u".repeat(97) },
      },
      UUID: "u-1",
    });
    tracker.handle({
      dataReceived: {
        crewChat: { text: "non-string", from: "Peer2", uid: 42 },
      },
      UUID: "u-1",
    });
    expect(seen).toHaveLength(4);
    expect(seen[0]).toEqual({
      text: "with uid",
      from: "Peer2",
      sender: "u-1",
      time: expect.any(Number),
      uid: "c-abc_123:xyz.9",
    });
    for (const msg of seen.slice(1)) {
      expect(msg).not.toHaveProperty("uid");
    }
  });

  it("carries optional AI agent attribution on crewChat and drops junk meta", () => {
    const seen: VdoChatMessage[] = [];
    const tracker = new VdoPeerTracker({ onChat: (m) => seen.push(m) });
    tracker.handle({
      dataReceived: {
        crewChat: {
          text: "@reviewer please pull",
          from: "Alice",
          uid: "c-agent-1",
          agent: { name: "Coder", handle: "coder", model: "qwen3.5:9b" },
        },
      },
      UUID: "u-agent-1",
    });
    tracker.handle({
      dataReceived: {
        crewChat: {
          text: "plain from agent",
          from: "Alice",
          agent: "junk",
        },
      },
      UUID: "u-agent-2",
    });
    expect(seen[0]).toEqual({
      text: "@reviewer please pull",
      from: "Alice",
      sender: "u-agent-1",
      time: expect.any(Number),
      uid: "c-agent-1",
      agent: { name: "Coder", handle: "coder", model: "qwen3.5:9b" },
    });
    expect(seen[1]).not.toHaveProperty("agent");
  });

  it("parses crew chat images over the sendData pipe", () => {
    const seen: unknown[] = [];
    const tracker = new VdoPeerTracker({ onChat: (m) => seen.push(m) });
    tracker.handle({
      dataReceived: {
        crewChatImage: {
          dataUrl: "data:image/jpeg;base64,AAAA",
          from: "Peer2",
          name: "pic.jpg",
        },
      },
      UUID: "u-1",
    });
    expect(seen).toEqual([
      {
        text: "",
        from: "Peer2",
        sender: "u-1",
        time: expect.any(Number),
        image: "data:image/jpeg;base64,AAAA",
        imageName: "pic.jpg",
      },
    ]);

    // Non-image payloads are rejected.
    tracker.handle({
      dataReceived: { crewChatImage: { dataUrl: "data:text/html;base64,AAAA" } },
    });
    expect(seen).toHaveLength(1);
  });

  it("carries AI image attribution on crewChatImage and drops junk meta", () => {
    const seen: VdoChatMessage[] = [];
    const tracker = new VdoPeerTracker({ onChat: (m) => seen.push(m) });
    tracker.handle({
      dataReceived: {
        crewChatImage: {
          dataUrl: "data:image/jpeg;base64,AAAA",
          from: "Owner",
          name: "cloudflare-1.jpg",
          aiImage: {
            prompt: "a clever crow",
            connection: "Cloudflare Free (image)",
            model: "@cf/black-forest-labs/flux-1-schnell",
          },
        },
      },
      UUID: "u-ai-1",
    });
    expect(seen[0]?.aiImage).toEqual({
      prompt: "a clever crow",
      connection: "Cloudflare Free (image)",
      model: "@cf/black-forest-labs/flux-1-schnell",
    });
    seen.length = 0;
    tracker.handle({
      dataReceived: {
        crewChatImage: {
          dataUrl: "data:image/jpeg;base64,AAAA",
          aiImage: "junk",
        },
      },
      UUID: "u-ai-2",
    });
    expect(seen[0]?.aiImage).toBeUndefined();
  });

  it("parses crewTyping pipe messages", () => {
    const seen: unknown[] = [];
    const tracker = new VdoPeerTracker({ onTyping: (t) => seen.push(t) });
    tracker.handle({
      dataReceived: { crewTyping: { from: "Peer2", channelId: "general" } },
      UUID: "u-9",
    });
    tracker.handle({ dataReceived: { crewTyping: { from: "Old", channelId: 7 } } });
    tracker.handle({ dataReceived: { crewTyping: {} } });
    expect(seen).toEqual([
      { from: "Peer2", channelId: "general", sender: "u-9" },
      { from: "Old" },
    ]);
  });

  it("parses crewLivePresence pipe messages and drops invalid ones", () => {
    const seen: unknown[] = [];
    const tracker = new VdoPeerTracker({
      onLivePresence: (p) => seen.push(p),
    });
    tracker.handle({
      dataReceived: {
        crewLivePresence: {
          from: "Peer2",
          topic: "feat/ui",
          head: "abc123",
          state: "paused-conflict",
        },
      },
      UUID: "u-9",
    });
    // Invalid envelopes (no sender, non-slug topic) are dropped, not
    // forwarded as chat.
    tracker.handle({
      dataReceived: { crewLivePresence: { topic: "feat/ui" } },
    });
    tracker.handle({
      dataReceived: {
        crewLivePresence: { from: "Peer3", topic: "Bad Topic!" },
      },
    });
    expect(seen).toEqual([
      {
        from: "Peer2",
        topic: "feat/ui",
        head: "abc123",
        state: "paused-conflict",
      },
    ]);
  });

  it("parses crewRooms pipe messages and drops invalid ones", () => {
    const seen: unknown[] = [];
    const tracker = new VdoPeerTracker({
      onCrewRooms: (c) => seen.push(c),
    });
    tracker.handle({
      dataReceived: {
        crewRooms: {
          from: "Peer2",
          ts: 99,
          rooms: [
            {
              id: "website",
              name: "Website",
              mode: "code",
              project: {
                repoUrl: "https://github.com/example/site.git",
                updatedAt: 55,
              },
            },
          ],
        },
      },
      UUID: "u-9",
    });
    tracker.handle({
      dataReceived: { crewRooms: { from: "Peer2", ts: 99, rooms: [] } },
    });
    tracker.handle({
      dataReceived: { crewRooms: { from: "Peer2", ts: 0, rooms: [] } },
    });
    tracker.handle({
      dataReceived: { crewRooms: "junk" },
    });
    expect(seen).toEqual([
      {
        from: "Peer2",
        ts: 99,
        rooms: [
          {
            id: "website",
            name: "Website",
            mode: "code",
            project: {
              repoUrl: "https://github.com/example/site.git",
              updatedAt: 55,
            },
          },
        ],
      },
    ]);
  });

  it("parses crewChatSync pipe messages and drops invalid ones", () => {
    const seen: unknown[] = [];
    const tracker = new VdoPeerTracker({
      onChatSync: (s) => seen.push(s),
    });
    tracker.handle({
      dataReceived: {
        crewChatSync: {
          v: 1,
          kind: "request",
          from: "Peer2",
          channelId: "general",
          requestId: "req-1",
          ts: 99,
        },
      },
      UUID: "u-9",
    });
    tracker.handle({
      dataReceived: {
        crewChatSync: {
          v: 1,
          kind: "reply",
          from: "Peer2",
          channelId: "general",
          requestId: "req-1",
          ts: 100,
          entries: [
            {
              uid: "u-1",
              from: "Peer2",
              time: 90,
              text: "missed message",
            },
            { from: "Peer2", time: 0, text: "invalid time" },
            { from: "Peer2", time: 91, text: "a".repeat(3000) },
          ],
        },
      },
      UUID: "u-9",
    });
    tracker.handle({
      dataReceived: { crewChatSync: { v: 2, kind: "request" } },
    });
    tracker.handle({
      dataReceived: {
        crewChatSync: {
          v: 1,
          kind: "reply",
          from: "Peer2",
          channelId: "general",
          requestId: "bad id!",
          ts: 100,
          entries: [],
        },
      },
    });
    tracker.handle({ dataReceived: { crewChatSync: "junk" } });
    expect(seen).toEqual([
      {
        v: 1,
        kind: "request",
        from: "Peer2",
        channelId: "general",
        requestId: "req-1",
        ts: 99,
      },
      {
        v: 1,
        kind: "reply",
        from: "Peer2",
        channelId: "general",
        requestId: "req-1",
        ts: 100,
        entries: [
          {
            uid: "u-1",
            from: "Peer2",
            time: 90,
            text: "missed message",
          },
          {
            from: "Peer2",
            time: 91,
            text: "a".repeat(2000),
          },
        ],
      },
    ]);
  });

  it("parses crewAgentStatus pipe messages and drops invalid ones", () => {
    const seen: unknown[] = [];
    const tracker = new VdoPeerTracker({
      onAgentStatus: (s) => seen.push(s),
    });
    tracker.handle({
      dataReceived: {
        crewAgentStatus: {
          from: "Peer2",
          kind: "tool",
          detail: "running tests",
          ts: 99,
        },
      },
      UUID: "u-9",
    });
    tracker.handle({
      dataReceived: { crewAgentStatus: { from: "Peer3", kind: "evil" } },
    });
    tracker.handle({
      dataReceived: { crewAgentStatus: { kind: "working" } },
    });
    expect(seen).toEqual([
      { from: "Peer2", kind: "tool", detail: "running tests", ts: 99 },
    ]);
  });

  it("ignores payloads without an action or UUID", () => {
    const seen: VdoPeer[][] = [];
    const tracker = new VdoPeerTracker({ onPeers: (p) => seen.push(p) });
    tracker.handle({});
    tracker.handle({ action: "view-connection", value: true });
    expect(seen).toEqual([]);
  });
});

describe("vdoDeviceIndex (list position, not deviceId)", () => {
  const devices: VdoDevice[] = [
    { deviceId: "cam-a", label: "Cam A", kind: "videoinput" },
    { deviceId: "cam-b", label: "Cam B", kind: "videoinput" },
    { deviceId: "mic-a", label: "Mic A", kind: "audioinput" },
    { deviceId: "mic-b", label: "Mic B", kind: "audioinput" },
    { deviceId: "mic-c", label: "Mic C", kind: "audioinput" },
  ];

  it("gives a camera its 0-based position among videoinput", () => {
    expect(vdoDeviceIndex(devices, "cam-a", "videoinput")).toBe(0);
    expect(vdoDeviceIndex(devices, "cam-b", "videoinput")).toBe(1);
  });

  it("gives a mic its 1-based position among audioinput", () => {
    expect(vdoDeviceIndex(devices, "mic-a", "audioinput")).toBe(1);
    expect(vdoDeviceIndex(devices, "mic-c", "audioinput")).toBe(3);
  });

  it("returns null for default, empty or a device that is gone", () => {
    expect(vdoDeviceIndex(devices, "default", "audioinput")).toBeNull();
    expect(vdoDeviceIndex(devices, "", "videoinput")).toBeNull();
    expect(vdoDeviceIndex(devices, null, "audioinput")).toBeNull();
    // A removed device never resolves to another one's position.
    expect(vdoDeviceIndex(devices, "mic-gone", "audioinput")).toBeNull();
  });
});

describe("peer-feature and URL-budget hardening", () => {
  const base = { channel: video, displayName: "Dev" };

  it("closes website embedding and file sharing on every guest", () => {
    const url = new URL(buildVdoUrl(base));
    // Short aliases of noiframe / nofileshare (save URL characters).
    expect(url.searchParams.has("nif")).toBe(true);
    expect(url.searchParams.has("nofiles")).toBe(true);
    // The full-length forms must not also be present (that would waste bytes).
    expect(url.searchParams.has("noiframe")).toBe(false);
    expect(url.searchParams.has("nofileshare")).toBe(false);
  });

  it("drops only decoration when a long name would break the URL limit", () => {
    const build = (displayName: string) =>
      buildVdoUrl({
        displayName,
        channel: video,
        layout: "tiles",
        audioDevice: "a".repeat(64),
        videoDevice: "b".repeat(64),
        startMuted: true,
      });
    const css = (href: string) =>
      atob(new URL(href).searchParams.get("base64css") ?? "");
    const keys = (href: string) => [...new URL(href).searchParams.keys()];
    const normal = build("Sam");
    const long = build("\u6f22".repeat(60));
    expect(css(normal)).toContain("url(\"data:");
    expect(long.length).toBeLessThanOrEqual(8192);
    expect(css(long)).not.toContain("url(\"data:");
    expect(css(long)).toContain(".holder");
    expect(keys(long)).toEqual(keys(normal));

    const extreme = build("N".repeat(7000));
    expect(extreme.length).toBeLessThanOrEqual(8192);
    expect(keys(extreme)).toEqual(keys(normal).filter((k) => k !== "base64css"));
  });
});

describe("audio-only guests are not cameras", () => {
  // VDO.Ninja's director reports audio-only guests as visible with video muted.
  const details = {
    a: { group: ["general"], label: "A", videoVisible: true, videoMuted: true },
    b: { group: ["general"], label: "B", videoVisible: true, videoMuted: false },
    c: { group: ["general"], label: "C", videoVisible: true },
    d: { group: ["general"], label: "D", videoVisible: false, videoMuted: false },
  };

  it("leaves them out of every camera count and tile flag", () => {
    expect(parsePresenceVideoCounts(details)).toEqual({ general: 2 });
    expect(parsePresenceCameraVideoCounts(details)).toEqual({ general: 2 });
    expect(parsePresenceStreamVideo(details)).toEqual({ a: false, b: true, c: true, d: false });
  });
});

describe("bridge of an AFK room", () => {
  const collect = (noCapture: boolean) => {
    const sent: Record<string, unknown>[] = [];
    const bridge = createVdoBridgeForTransport(
      { send: (m) => sent.push(m), subscribe: () => () => {} },
      {},
      { noCapture },
    );
    sent.length = 0;
    bridge.setCamera(true);
    bridge.setMicMuted(false);
    bridge.toggleMic();
    bridge.send({ camera: "toggle" });
    bridge.send({ changeVideoDevice: 0 });
    bridge.send({ changeAudioDevice: 1 });
    return sent;
  };

  it("never passes on a command that could start the camera or mic", () => {
    expect(collect(true)).toEqual([]);
  });

  it("passes the same commands in other rooms", () => {
    expect(collect(false)).toHaveLength(6);
  });

  it("still lets the camera and mic be switched off", () => {
    const sent: Record<string, unknown>[] = [];
    const bridge = createVdoBridgeForTransport(
      { send: (m) => sent.push(m), subscribe: () => () => {} },
      {},
      { noCapture: true },
    );
    sent.length = 0;
    bridge.setCamera(false);
    bridge.setMicMuted(true);
    bridge.hangup();
    expect(sent).toEqual([{ camera: false }, { mic: false }, { close: true }]);
  });
});

describe("createVdoBridgeForTransport (pop-out stage path)", () => {
  it("asks one phone page to hang up, and never sends its key to everyone", () => {
    const sent: Record<string, unknown>[] = [];
    const bridge = createVdoBridgeForTransport({ send: (m) => sent.push(m), subscribe: () => () => {} });
    sent.length = 0;
    bridge.endPhone('odd"]);alert(1);//', "k3y");
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty("sendRequest");
    const id = 'odd"]);alert(1);//';
    const asked: unknown[] = [];
    const page = { rpcs: { [id]: {} }, sendRequest: (...args: unknown[]) => asked.push(args) };
    new Function("session", String(sent[0].value))(page);
    expect(asked).toEqual([[{ hangup: true, remote: "k3y" }, id]]);
  });

  it("asks for a picture again, but leaves a connection that works alone", () => {
    const sent: Record<string, unknown>[] = [];
    const bridge = createVdoBridgeForTransport({ send: (m) => sent.push(m), subscribe: () => () => {} });
    sent.length = 0;
    const id = 'odd"]);alert(1);//';
    bridge.watchAgain(id);
    const run = (state: string) => {
      const done: string[] = [];
      const page = {
        rpcs: { u1: { streamID: id, connectionState: state }, u2: { streamID: "other", connectionState: "new" } },
        watchTimeoutList: { [id]: 0 },
        closeRPC: (uuid: string) => done.push(`close ${uuid}`),
        watchStream: (streamID: string) => done.push(`watch ${streamID}`),
      };
      new Function("session", String(sent[0].value))(page);
      return done;
    };
    expect(run("connecting")).toEqual(["close u1", `watch ${id}`]);
    expect(run("connected")).toEqual([]);
  });

  it("sends current-API mic/volume/camera/close commands", () => {
    const sent: Record<string, unknown>[] = [];
    const bridge = createVdoBridgeForTransport({
      send: (m) => sent.push(m),
      subscribe: () => () => {},
    });

    bridge.setMicMuted(true);
    bridge.setMicMuted(false);
    bridge.toggleMic();
    bridge.setSpeakerMuted(true);
    bridge.setSpeakerMuted(false);
    bridge.setPeerVolume("streamAlice", 0.35);
    bridge.setPeerVolume("streamBob", 1.4);
    bridge.setPeerVolume("", 0.5);
    bridge.setCamera(false);
    bridge.hangup();

    expect(sent).toEqual([
      { getLoudness: true },
      { getDeviceList: true, cib: "crew-devices" },
      { mic: false },
      { mic: true },
      { mic: "toggle" },
      { mute: true },
      { mute: false },
      { volume: 0.35, target: "streamAlice" },
      { volume: 1, target: "streamBob" },
      { camera: false },
      { close: true },
    ]);
  });
});

describe("agent guests are not people", () => {
  const details = {
    cib: "crew-presence",
    s1: { group: ["general"], label: "Alice", videoVisible: true },
    s2: { group: ["ai-chat"], label: "CrowAi", videoVisible: true },
    s3: { group: ["firstflight"], label: "Ollama", videoVisible: true },
    s4: { group: ["ai-chat"], label: "Bob", videoVisible: true },
  };

  it("recognises legacy bridge/agent guest labels and public agent voice", () => {
    expect(isAgentGuest("CrowAi", "CrowAi")).toBe(true);
    expect(isAgentGuest(undefined, "Ollama")).toBe(true);
    expect(isAgentGuest("s1", "Alice")).toBe(false);
    expect(isAgentGuest()).toBe(false);
    expect(agentVoiceLabel("Ollama")).toBe("Ollama (voice)");
    expect(isAgentVoiceLabel("Ollama (voice)")).toBe(true);
    expect(isAgentGuest("crewvoice_1", "Ollama (voice)")).toBe(true);
    expect(parsePresenceCounts({
      ...details,
      voice: { group: ["general"], label: "Ollama (voice)" },
    })).toEqual({ general: 1, "ai-chat": 1 });
  });

  it("excludes agent guests from people and video counts", () => {
    expect(parsePresenceCounts(details)).toEqual({ general: 1, "ai-chat": 1 });
    expect(parsePresenceVideoCounts(details)).toEqual({ general: 1, "ai-chat": 1 });
  });

  it("reports which groups contain agent guests for the room AI marker", () => {
    expect(parsePresenceAgentGroups(details)).toEqual({
      "ai-chat": ["crowai"],
      firstflight: ["ollama"],
    });
    expect(parsePresenceAgentGroups({})).toEqual({});
  });
});

describe("dedicated screen-share guest", () => {
  it("labels and builds a minimal second-guest screenshare URL", () => {
    expect(screenShareLabel("Sam")).toBe("Sam (screen)");
    expect(isScreenShareLabel("Sam (screen)")).toBe(true);
    expect(isScreenShareLabel("Sam")).toBe(false);
    const url = new URL(
      buildScreenShareUrl({
        displayName: "Sam",
        channel: video,
        room: "crew-test-room",
        password: "pw",
      }),
    );
    expect(url.searchParams.get("label")).toBe("Sam (screen)");
    expect(url.searchParams.get("group")).toBe("general:screen");
    expect(url.searchParams.has("screenshare")).toBe(true);
    expect(url.searchParams.has("push")).toBe(true);
    expect(url.searchParams.get("audiodevice")).toBe("0");
    expect(url.searchParams.has("screensharevideoonly")).toBe(true);
    expect(url.searchParams.has("webcam")).toBe(false);
    expect(url.searchParams.has("videodevice")).toBe(false);
    expect(url.searchParams.has("base64css")).toBe(false);
    expect(url.toString().length).toBeLessThan(1500);
  });

  it("detects screen streams and excludes them from people + camera counts", () => {
    const details = {
      cib: "crew-presence",
      main: { group: ["general"], label: "Sam", videoVisible: true },
      screen: {
        group: ["general"],
        label: "Sam (screen)",
        videoVisible: true,
      },
      legacy: {
        group: ["general"],
        label: "Alex",
        videoVisible: true,
        screenshare_url: true,
        miscellaneous: { screenShareState: true },
      },
      cam: { group: ["general"], label: "Bob", videoVisible: true },
    };
    // People: dedicated screen guest excluded; legacy main stays once.
    expect(parsePresenceCounts(details)).toEqual({ general: 3 });
    // Cameras: both screen streams excluded; main Sam + Bob remain.
    expect(parsePresenceCameraVideoCounts(details)).toEqual({ general: 2 });
    // Video visibility (tiles/backdrop) still includes screens.
    expect(parsePresenceVideoCounts(details)).toEqual({ general: 4 });
    const screens = parsePresenceScreenStreams(details);
    expect(screens.screen).toMatchObject({
      label: "Sam (screen)",
      active: false,
      screenshareUrl: false,
      videoVisible: true,
      groups: ["general"],
    });
    expect(screens.legacy).toMatchObject({
      label: "Alex",
      active: true,
      screenshareUrl: true,
      videoVisible: true,
      groups: ["general"],
    });
    expect(screens.main).toBeUndefined();
  });

  it("requires an active or visible-video signal for screen streams", () => {
    const streams = parsePresenceScreenStreams({
      cib: "crew-presence",
      stopped: {
        group: ["general:screen"],
        label: "Sam (screen)",
        videoVisible: false,
        screenshare_url: true,
        miscellaneous: { screenShareState: false },
      },
      live: {
        group: ["general:screen"],
        label: "Alex (screen)",
        videoVisible: true,
      },
      activeLegacy: {
        group: ["general"],
        label: "Legacy",
        videoVisible: false,
        screenshare_url: true,
        miscellaneous: { screenShareState: true },
      },
    });
    expect(streams.stopped).toMatchObject({
      active: false,
      screenshareUrl: true,
      videoVisible: false,
    });
    expect(isScreenStreamActive(streams.stopped!)).toBe(false);
    expect(isScreenStreamActive(streams.live!)).toBe(true);
    expect(isScreenStreamActive(streams.activeLegacy!)).toBe(true);
  });

  it("ignores :screen sibling groups in people counts", () => {
    expect(
      parsePresenceCounts({
        cib: "crew-presence",
        main: { group: ["general", "general:screen"], label: "Sam" },
        lone: { group: ["afk:screen"], label: "Alex" },
      }),
    ).toEqual({ general: 1 });
  });

  it("flags only legacy main-guest shares for backdrop suppression", () => {
    const streams = parsePresenceScreenStreams({
      cib: "crew-presence",
      legacy: {
        group: ["general"],
        label: "Alex",
        videoVisible: true,
        screenshare_url: true,
        miscellaneous: { screenShareState: true },
      },
      other: {
        group: ["afk"],
        label: "Bob",
        screenshare_url: true,
      },
    });
    expect(isLegacyScreenShareInGroup(streams, "general")).toBe(true);
    expect(isLegacyScreenShareInGroup(streams, "afk")).toBe(true);
    expect(isLegacyScreenShareInGroup(streams, "elsewhere")).toBe(false);
    const dedicatedOnly = parsePresenceScreenStreams({
      cib: "crew-presence",
      dedicated: {
        group: ["general"],
        label: "Sam (screen)",
        videoVisible: true,
      },
    });
    expect(isLegacyScreenShareInGroup(dedicatedOnly, "general")).toBe(false);
  });

  it("relays VDO screen-share-state events without a UUID", () => {
    const states: Array<[boolean, string | undefined]> = [];
    const tracker = new VdoPeerTracker({
      onScreenShareState: (active, streamID) => states.push([active, streamID]),
    });
    tracker.handle({
      action: "screen-share-state",
      value: true,
      streamID: "abc123",
    });
    tracker.handle({ action: "screen-share-state", value: false });
    expect(states).toEqual([
      [true, "abc123"],
      [false, undefined],
    ]);
  });
});

describe("OBS second-guest screen fallback", () => {
  it("builds a separate 1080p camera-guest URL with the screen label", () => {
    const url = new URL(
      buildObsShareUrl({
        displayName: "Sam",
        channel: video,
        room: "crew-test-room",
        password: "pw",
        deviceId: "obs-dev-123",
      }),
    );
    expect(url.searchParams.get("label")).toBe("Sam (screen)");
    expect(url.searchParams.get("group")).toBe("general:screen");
    expect(url.searchParams.get("videodevice")).toBe("obs-dev-123");
    expect(url.searchParams.has("webcam")).toBe(true);
    expect(url.searchParams.has("push")).toBe(true);
    expect(url.searchParams.get("audiodevice")).toBe("0");
    expect(url.searchParams.get("quality")).toBe("0");
    // Keeps text at full size; the preview page limits its own rate.
    expect(url.searchParams.get("contenthint")).toBe("detail");
    expect(url.searchParams.has("screenshare")).toBe(false);
    expect(url.searchParams.has("base64css")).toBe(false);
    expect(url.toString().length).toBeLessThan(1500);
  });
});
