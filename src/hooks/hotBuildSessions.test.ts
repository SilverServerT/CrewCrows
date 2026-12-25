import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useHotBuildActions } from "./useHotBuildActions";
import type { HotSessions } from "./useHotSessions";
import { useOwnHotBuild } from "./useOwnHotBuild";
import { usePeerHotBuilds } from "./usePeerHotBuilds";
import type { CrewHotBuild } from "../lib/hotload";
import { buildHotTabs } from "../lib/hotTabs";

// Two people hotload the same topic. The hooks run through a server render with
// a fake desktop, and each check reads what the preview tabs would show.

const X = "a".repeat(16);
const X2 = "b".repeat(16);
const Y = "c".repeat(16);
const MINE = "d".repeat(16);
const TOPIC = "demo";

function render<T>(useIt: () => T): T {
  const out: T[] = [];
  renderToStaticMarkup(
    createElement(() => {
      out.push(useIt());
      return null;
    }),
  );
  return out[0];
}

const announce = (
  from: string,
  buildId: string,
  action: CrewHotBuild["action"] = "publish",
): CrewHotBuild => ({ from, topic: TOPIC, buildId, title: TOPIC, action, ts: 1 });

const session = (buildId: string, url: string) => ({
  url,
  port: 1,
  buildId,
  displayedBuildId: buildId,
  slug: TOPIC,
});

function rig({ follow = [] as string[] } = {}) {
  vi.stubGlobal("localStorage", {
    getItem: () =>
      JSON.stringify({
        follow: Object.fromEntries(follow.map((n) => [`${n}:${TOPIC}`, true])),
      }),
    setItem: () => {},
    removeItem: () => {},
  });
  /** What this device's build folder hashes to. */
  const disk = { id: X };
  let starts = 0;
  const desktop = {
    hashHotBuild: vi.fn(async () => ({ ok: true, buildId: disk.id })),
    startHotBuild: vi.fn(async () => ({
      ok: true,
      session: { ...session(disk.id, `url-${++starts}`) },
    })),
    stopHotBuild: vi.fn(async () => ({ ok: true })),
  };
  const hotSessionsRef = { current: {} as HotSessions };
  const setHotSessions = (next: HotSessions | ((p: HotSessions) => HotSessions)) => {
    hotSessionsRef.current =
      typeof next === "function" ? next(hotSessionsRef.current) : next;
  };
  const hotBuildsRef = { current: {} as Record<string, CrewHotBuild> };
  const ownHotSlugRef = { current: null as string | null };
  const activeHotTabRef = { current: "dev" };
  const shared = {
    desktop: desktop as never,
    channelIdRef: { current: "room" },
    crewRef: { current: { id: "crew" } as never },
    sessionRef: { current: { displayName: "Me" } as never },
    hotSessionsRef,
    setHotSessions,
    ownHotSlugRef,
    roomOutputDirFor: () => "",
  };
  const peer = render(() =>
    usePeerHotBuilds({ ...shared, appendChat: () => {}, activeHotTabRef }),
  );
  const actions = render(() =>
    useHotBuildActions({
      ...shared,
      bridgeRef: { current: null },
      setMediaNotice: () => {},
      setActiveHotTab: () => {},
      setHotloadError: () => {},
      hotBuildsRef,
      hotFollowRef: peer.hotFollowRef,
      setHotFollow: () => {},
      setHotPills: () => {},
      refreshHotLocal: async () => disk.id,
    }),
  );
  const hear = async (build: CrewHotBuild) => {
    const key = `${build.from}:${TOPIC}`;
    hotBuildsRef.current = { ...hotBuildsRef.current, [key]: build };
    peer.hotBuildsRef.current = hotBuildsRef.current;
    peer.receiveHotBuild(build);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  /** The build folder changes and the watcher reports it. */
  const change = (buildId: string) => {
    disk.id = buildId;
    peer.applyPeerHotChange({ crewId: "crew", slug: TOPIC, buildId });
  };
  const open = (from: string, buildId: string) =>
    actions.openHotBuild({ from, topic: TOPIC, buildId, title: TOPIC });
  const publishMine = () => {
    ownHotSlugRef.current = TOPIC;
    setHotSessions({ [TOPIC]: session(MINE, "mine") });
  };
  const url = (from: string) =>
    buildHotTabs({
      previewUrl: "",
      ownHot: null,
      hotBuilds: hotBuildsRef.current,
      hotLocal: {},
      hotSessions: hotSessionsRef.current,
      hotPills: {},
      hotFollow: { follow: {} },
      hotViewing: {},
      hotReloadNonces: {},
    }).find((t) => t.id === `hot:${from}:${TOPIC}`)?.url ?? null;
  return {
    disk, desktop, hotSessionsRef, ownHotSlugRef, activeHotTabRef,
    actions, hear, change, open, publishMine, url,
  };
}

beforeEach(() => vi.unstubAllGlobals());

describe("another person's tab only shows their build", () => {
  it("shows nothing of my published build under Bob", async () => {
    const r = rig();
    r.publishMine();
    await r.hear(announce("Bob", Y));
    expect(r.url("Bob")).toBeNull();
  });

  it("shows nothing of Alice's copy under Bob, also after he stops", async () => {
    const r = rig();
    await r.hear(announce("Alice", X));
    await r.open("Alice", X);
    await r.hear(announce("Bob", Y));
    expect(r.url("Bob")).toBeNull();
    await r.hear(announce("Bob", Y, "unpublish"));
    expect(r.url("Bob")).toBeNull();
    expect(r.url("Alice")).toBe("url-1");
  });

  it("drops Alice's preview when the session moves to Bob's build", async () => {
    const r = rig();
    await r.hear(announce("Alice", X));
    await r.open("Alice", X);
    await r.hear(announce("Bob", Y));
    r.disk.id = Y;
    await r.open("Bob", Y);
    expect(r.url("Bob")).toBe("url-2");
    expect(r.url("Alice")).toBeNull();
  });

  it("drops Alice's paused preview when the folder turns into Bob's build", async () => {
    const r = rig();
    await r.hear(announce("Alice", X));
    await r.open("Alice", X);
    await r.hear(announce("Bob", Y));
    r.change(Y);
    expect(r.url("Alice")).toBeNull();
    expect(r.url("Bob")).toBeNull();
  });
});

describe("working cases", () => {
  it("opens a single builder's build", async () => {
    const r = rig();
    await r.hear(announce("Alice", X));
    expect(r.url("Alice")).toBeNull();
    await r.open("Alice", X);
    expect(r.url("Alice")).toBe("url-1");
  });

  it.each(["announce first", "watcher first"])(
    "updates a followed build by itself (%s)",
    async (order) => {
      const r = rig({ follow: ["Alice"] });
      await r.hear(announce("Alice", X));
      if (order === "watcher first") r.change(X2);
      r.disk.id = X2;
      await r.hear(announce("Alice", X2));
      if (order === "announce first") r.change(X2);
      expect(r.url("Alice")).not.toBeNull();
      expect(r.hotSessionsRef.current[TOPIC].displayedBuildId).toBe(X2);
    },
  );

  it("reads the output folder a limited number of times", async () => {
    const r = rig({ follow: ["Alice"] });
    r.disk.id = X;
    for (let i = 0; i < 40; i += 1) await r.hear(announce(`P${i}`, X2));
    expect(vi.mocked(r.desktop.hashHotBuild).mock.calls.length).toBeLessThan(10);
    await r.hear(announce("Alice", X));
    expect(r.url("Alice")).not.toBeNull();
  });

  it("keeps a paused snapshot in the tab it was opened for", async () => {
    const r = rig();
    await r.hear(announce("Alice", X));
    await r.open("Alice", X);
    r.change(X2);
    await r.hear(announce("Alice", X2));
    expect(r.url("Alice")).toBe("url-1");
    expect(r.hotSessionsRef.current[TOPIC].displayedBuildId).toBe(X);
  });

  it("shows an identical build in each tab once that tab is opened", async () => {
    const r = rig();
    await r.hear(announce("Alice", X));
    await r.hear(announce("Bob", X));
    await r.open("Alice", X);
    expect(r.url("Bob")).toBeNull();
    await r.open("Bob", X);
    expect(r.url("Alice")).toBe("url-1");
    expect(r.url("Bob")).toBe("url-1");
  });

  it("shows my own identical build once opened, without restarting it", async () => {
    const r = rig();
    r.publishMine();
    r.disk.id = MINE;
    await r.hear(announce("Bob", MINE));
    await r.open("Bob", MINE);
    expect(r.url("Bob")).toBe("mine");
    expect(r.desktop.startHotBuild).not.toHaveBeenCalled();
  });

  it("does not load unverified files on reload", async () => {
    const r = rig();
    await r.hear(announce("Alice", X));
    await r.open("Alice", X);
    r.change(X2);
    r.actions.reloadHotTab(`hot:Alice:${TOPIC}`);
    expect(r.url("Alice")).toBeNull();
  });
});

describe("my published session is left alone", () => {
  const untouched = (r: ReturnType<typeof rig>) => {
    expect(r.desktop.startHotBuild).not.toHaveBeenCalled();
    expect(r.desktop.stopHotBuild).not.toHaveBeenCalled();
    expect(r.hotSessionsRef.current[TOPIC]).toMatchObject(session(MINE, "mine"));
  };

  it("when I open someone's differing build", async () => {
    const r = rig();
    r.publishMine();
    await r.hear(announce("Bob", Y));
    r.disk.id = Y;
    expect(await r.open("Bob", Y)).toBe(false);
    untouched(r);
    expect(r.url("Bob")).toBeNull();
  });

  it("when a followed builder announces", async () => {
    const r = rig({ follow: ["Bob"] });
    r.publishMine();
    r.disk.id = Y;
    await r.hear(announce("Bob", Y));
    untouched(r);
  });

  it("when I click a peer's update pill", async () => {
    const r = rig();
    r.publishMine();
    await r.hear(announce("Bob", Y));
    r.disk.id = Y;
    await r.actions.onHotPillClick(`hot:Bob:${TOPIC}`);
    untouched(r);
  });

  it("when I publish while their build is still starting", async () => {
    const r = rig();
    await r.hear(announce("Bob", Y));
    r.disk.id = Y;
    r.desktop.startHotBuild.mockImplementationOnce(async () => {
      r.publishMine();
      return { ok: true, session: session(MINE, "other") };
    });
    await r.open("Bob", Y);
    expect(r.desktop.stopHotBuild).not.toHaveBeenCalled();
    expect(r.hotSessionsRef.current[TOPIC].url).toBe("mine");
  });
});

describe("claiming my topic", () => {
  it("forgets a session whose start did not give the announced build", async () => {
    const r = rig();
    await r.hear(announce("Alice", X));
    await r.open("Alice", X);
    await r.hear(announce("Bob", Y));
    r.disk.id = Y;
    r.desktop.startHotBuild.mockImplementationOnce(async () => ({
      ok: true,
      session: session(X2, "changed"),
    }));
    expect(await r.open("Bob", Y)).toBe(false);
    expect(r.desktop.stopHotBuild).toHaveBeenCalledTimes(1);
    expect(r.hotSessionsRef.current[TOPIC]).toBeUndefined();
  });

  it.each([
    ["keeps the claim once published", true, TOPIC],
    ["drops the claim when publishing fails", false, null],
  ])("%s", async (_name, ok, expected) => {
    const ownHotSlugRef = { current: null as string | null };
    let claimedDuringStart: string | null = null;
    const own = render(() =>
      useOwnHotBuild({
        desktop: {
          startHotBuild: async () => {
            claimedDuringStart = ownHotSlugRef.current;
            return ok
              ? { ok, session: session(MINE, "mine") }
              : { ok, error: "no" };
          },
        } as never,
        crewId: "crew",
        channel: null,
        topic: TOPIC,
        bridgeRef: { current: null },
        channelIdRef: { current: null },
        crewRef: { current: { id: "crew" } as never },
        customChannelsRef: { current: [] },
        sessionRef: { current: { displayName: "Me" } as never },
        previewSettingsRef: { current: { topic: TOPIC } },
        appendChat: () => {},
        hotSessionsRef: { current: {} },
        setHotSessions: () => {},
        ownHotSlugRef,
        setActiveHotTab: () => {},
        setHotloadError: () => {},
        roomOutputDirFor: () => "",
        applyPeerHotChange: () => {},
        clearPeerHotBuilds: () => {},
      }),
    );
    await own.publishOwnHot();
    expect(claimedDuringStart).toBe(TOPIC);
    expect(ownHotSlugRef.current).toBe(expected);
  });

  it.each(["publishOwnHot", "buildAndPublishOwnHot"] as const)(
    "%s claims the topic again when leaving cleared it during the start",
    async (action) => {
      const ownHotSlugRef = { current: null as string | null };
      const start = vi.fn(async () => {
        ownHotSlugRef.current = null;
        return { ok: true, session: session(MINE, "mine") };
      });
      const channels = [{ id: "room", project: { outputDir: "dist" } }];
      const own = render(() =>
        useOwnHotBuild({
          desktop: { startHotBuild: start, publishProjectBuild: start } as never,
          crewId: "crew",
          channel: null,
          topic: TOPIC,
          bridgeRef: { current: null },
          channelIdRef: { current: "room" },
          crewRef: { current: { id: "crew", channels } as never },
          customChannelsRef: { current: [] },
          sessionRef: { current: { displayName: "Me" } as never },
          previewSettingsRef: { current: { topic: TOPIC } },
          appendChat: () => {},
          hotSessionsRef: { current: {} },
          setHotSessions: () => {},
          ownHotSlugRef,
          setActiveHotTab: () => {},
          setHotloadError: () => {},
          roomOutputDirFor: () => "",
          applyPeerHotChange: () => {},
          clearPeerHotBuilds: () => {},
        }),
      );
      await (action === "publishOwnHot"
        ? own.publishOwnHot()
        : own.buildAndPublishOwnHot());
      expect(start).toHaveBeenCalledTimes(1);
      expect(ownHotSlugRef.current).toBe(TOPIC);
    },
  );
});
