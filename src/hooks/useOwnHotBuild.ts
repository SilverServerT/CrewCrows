import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { Channel } from "../config";
import type { HotSessions } from "./useHotSessions";
import type { ChatEntry } from "../lib/chatHistory";
import type { Crew } from "../lib/crews";
import type { CrewDesktop, HotChanged } from "../lib/desktop";
import {
  buildCrewHotBuild,
  DEV_HOT_TAB_ID,
  ownHotTabId,
  type CrewHotBuild,
} from "../lib/hotload";
import type { Session } from "../lib/invite";
import { LIVE_PREVIEW_TOPIC_RE } from "../lib/livePreview";
import { parseCommandLine } from "../lib/roomProject";
import type { VdoBridge } from "../lib/vdo";

/**
 * This device's own live build: publish, build and publish, stop, keep it
 * announced and notice new output. Also listens for local file changes and
 * stops every session on leave.
 */
export function useOwnHotBuild({
  desktop,
  crewId,
  channel,
  topic,
  bridgeRef,
  channelIdRef,
  crewRef,
  customChannelsRef,
  sessionRef,
  previewSettingsRef,
  appendChat,
  hotSessionsRef,
  setHotSessions,
  ownHotSlugRef,
  setActiveHotTab,
  setHotloadError,
  roomOutputDirFor,
  applyPeerHotChange,
  clearPeerHotBuilds,
}: {
  desktop: CrewDesktop | null;
  crewId: string;
  channel: Channel | null;
  /** Topic slug from the preview settings. */
  topic: string;
  bridgeRef: RefObject<VdoBridge | null>;
  channelIdRef: RefObject<string | null>;
  crewRef: RefObject<Crew>;
  customChannelsRef: RefObject<Channel[]>;
  sessionRef: RefObject<Session>;
  previewSettingsRef: RefObject<{ topic: string }>;
  appendChat: (entry: Omit<ChatEntry, "id">, channelId: string) => void;
  // From useHotSessions.
  hotSessionsRef: RefObject<HotSessions>;
  setHotSessions: Dispatch<SetStateAction<HotSessions>>;
  ownHotSlugRef: RefObject<string | null>;
  setActiveHotTab: Dispatch<SetStateAction<string>>;
  setHotloadError: Dispatch<SetStateAction<string | null>>;
  roomOutputDirFor: (channelId: string | null | undefined) => string;
  // What other people's builds need on a local change and on leave.
  applyPeerHotChange: (changed: HotChanged) => void;
  clearPeerHotBuilds: () => void;
}) {
  const [ownHot, setOwnHot] = useState<{
    slug: string;
    url: string;
    port: number;
    buildId: string;
    name: string;
    fileCount: number;
    totalBytes: number;
  } | null>(null);
  const ownHotRef = useRef(ownHot);
  useEffect(() => {
    ownHotRef.current = ownHot;
  }, [ownHot]);
  const [hotloadBusy, setHotloadBusy] = useState(false);
  const [hotDetectedBuildId, setHotDetectedBuildId] = useState<string | null>(
    null,
  );
  const lastHotAnnounceRef = useRef(0);

  // --- Hotload builds v1 ---
  // Publish = start THIS device's loopback session for the topic slug,
  // then announce identity (buildId) only. Viewers verify their own
  // replica's hash before anything opens: mismatch = "sync needed",
  // never the wrong content shown as current.

  const sendHotBuild = useCallback((build: CrewHotBuild) => {
    try {
      bridgeRef.current?.send({ sendData: { crewHotBuild: build } });
    } catch {
      // Transport not ready; re-announced on join / interval.
    }
  }, [bridgeRef]);

  const announceOwnHot = useCallback(
    (slug: string, buildId: string) => {
      const env = buildCrewHotBuild({
        from: sessionRef.current.displayName,
        topic: slug,
        buildId,
        title: slug,
        action: "publish",
      });
      if (!env) return;
      sendHotBuild(env);
      lastHotAnnounceRef.current = Date.now();
    },
    [sendHotBuild, sessionRef],
  );

  const publishOwnHot = useCallback(
    async (viaPick: boolean) => {
      if (!desktop || hotloadBusy) return;
      const slug = previewSettingsRef.current.topic;
      if (!LIVE_PREVIEW_TOPIC_RE.test(slug)) {
        setHotloadError("Set a valid topic slug below first, then hotload.");
        return;
      }
      setHotloadBusy(true);
      setHotloadError(null);
      const previousSlug = ownHotSlugRef.current;
      ownHotSlugRef.current = slug;
      let published = false;
      try {
        const cid = channelIdRef.current;
        const result = viaPick
          ? await desktop.pickHotBuild(crewId, slug)
          : await desktop.startHotBuild(
              crewId,
              slug,
              undefined,
              cid ?? "",
              roomOutputDirFor(cid),
            );
        if (!result.ok || !result.session) {
          setHotloadError(
            result.ok ? "No build folder selected." : result.error,
          );
          return;
        }
        const s = result.session;
        // Leaving during the start may have cleared the claim.
        ownHotSlugRef.current = slug;
        published = true;
        setOwnHot({
          slug,
          url: s.url,
          port: s.port,
          buildId: s.buildId,
          name: s.name,
          fileCount: s.fileCount,
          totalBytes: s.totalBytes,
        });
        setHotSessions((prev) => ({
          ...prev,
          [slug]: {
            url: s.url,
            port: s.port,
            buildId: s.buildId,
            displayedBuildId: s.buildId,
            slug,
          },
        }));
        setHotDetectedBuildId(null);
        setActiveHotTab(ownHotTabId(slug));
        announceOwnHot(slug, s.buildId);
        const channelId = channelIdRef.current;
        if (channelId) {
          appendChat(
            {
              text: `${sessionRef.current.displayName} hotloaded a build — ${slug}`,
              from: sessionRef.current.displayName,
              self: true,
              time: Date.now(),
              hotBuild: {
                from: sessionRef.current.displayName,
                topic: slug,
                buildId: s.buildId,
                title: slug,
              },
            },
            channelId,
          );
        }
      } catch {
        setHotloadError("Couldn't start the hotload preview.");
      } finally {
        if (!published) ownHotSlugRef.current = previousSlug;
        setHotloadBusy(false);
      }
    },
    [
      desktop,
      hotloadBusy,
      crewId,
      announceOwnHot,
      appendChat,
      roomOutputDirFor,
      channelIdRef,
      previewSettingsRef,
      sessionRef,
      ownHotSlugRef,
      setActiveHotTab,
      setHotloadError,
      setHotSessions,
    ],
  );

  const [buildingPublish, setBuildingPublish] = useState(false);
  const [buildPublishError, setBuildPublishError] = useState<string | null>(
    null,
  );
  const [buildPublishOutput, setBuildPublishOutput] = useState<string | null>(
    null,
  );
  const buildAndPublishOwnHot = useCallback(async () => {
    if (!desktop || buildingPublish) return;
    const channelId = channelIdRef.current;
    if (!channelId) return;
    const slug = previewSettingsRef.current.topic;
    if (!LIVE_PREVIEW_TOPIC_RE.test(slug)) {
      setBuildPublishError("Set a valid topic slug below first, then build.");
      return;
    }
    const room = [
      ...crewRef.current.channels,
      ...customChannelsRef.current,
    ].find((c) => c.id === channelId);
    const project = room?.project;
    if (!project?.outputDir) {
      setBuildPublishError("Set the room's project output dir first.");
      return;
    }
    setBuildingPublish(true);
    setBuildPublishError(null);
    setBuildPublishOutput(null);
    try {
      if (project.buildCommand) {
        const parsed = parseCommandLine(project.buildCommand);
        if (!parsed.ok) {
          setBuildPublishError(parsed.error);
          return;
        }
        const built = await desktop.runProjectBuild(
          crewRef.current.id,
          channelId,
          parsed.argv,
        );
        if (!built.ok) {
          setBuildPublishError(built.error);
          return;
        }
        setBuildPublishOutput(built.output || "");
        if (!built.passed) {
          const tail = built.output
            ? ` ${built.output.trim().split("\n").slice(-3).join(" | ").slice(0, 300)}`
            : "";
          setBuildPublishError(
            `Build failed${built.timedOut ? " (timed out)" : ""}${
              built.exitCode !== null ? ` (exit ${built.exitCode})` : ""
            }.${tail}`,
          );
          return;
        }
      }
      const previousSlug = ownHotSlugRef.current;
      ownHotSlugRef.current = slug;
      const result = await desktop
        .publishProjectBuild(
          crewRef.current.id,
          channelId,
          slug,
          project.outputDir,
        )
        .catch((error: unknown) => {
          ownHotSlugRef.current = previousSlug;
          throw error;
        });
      if (!result.ok || !result.session) {
        ownHotSlugRef.current = previousSlug;
        setBuildPublishError(
          result.ok ? "No build output was published." : result.error,
        );
        return;
      }
      const s = result.session;
      // Leaving during the start may have cleared the claim.
      ownHotSlugRef.current = slug;
      setOwnHot({
        slug,
        url: s.url,
        port: s.port,
        buildId: s.buildId,
        name: s.name,
        fileCount: s.fileCount,
        totalBytes: s.totalBytes,
      });
      setHotSessions((prev) => ({
        ...prev,
        [slug]: {
          url: s.url,
          port: s.port,
          buildId: s.buildId,
          displayedBuildId: s.buildId,
          slug,
        },
      }));
      setHotDetectedBuildId(null);
      setActiveHotTab(ownHotTabId(slug));
      announceOwnHot(slug, s.buildId);
      appendChat(
        {
          text: `${sessionRef.current.displayName} built and hotloaded a build — ${slug}`,
          from: sessionRef.current.displayName,
          self: true,
          time: Date.now(),
          hotBuild: {
            from: sessionRef.current.displayName,
            topic: slug,
            buildId: s.buildId,
            title: slug,
          },
        },
        channelId,
      );
    } catch {
      setBuildPublishError("Build & publish failed.");
    } finally {
      setBuildingPublish(false);
    }
  }, [
    desktop,
    buildingPublish,
    announceOwnHot,
    appendChat,
    channelIdRef,
    crewRef,
    customChannelsRef,
    previewSettingsRef,
    sessionRef,
    ownHotSlugRef,
    setActiveHotTab,
    setHotSessions,
  ]);

  const stopOwnHot = useCallback(async () => {
    const own = ownHotRef.current;
    if (!desktop || !own) return;
    const env = buildCrewHotBuild({
      from: sessionRef.current.displayName,
      topic: own.slug,
      buildId: own.buildId,
      title: own.slug,
      action: "unpublish",
    });
    if (env) sendHotBuild(env);
    try {
      await desktop.stopHotBuild(crewRef.current.id, own.slug);
    } catch {
      // Local cleanup below still runs.
    }
    ownHotSlugRef.current = null;
    setOwnHot(null);
    setHotSessions((prev) => {
      const next = { ...prev };
      delete next[own.slug];
      return next;
    });
    setActiveHotTab(DEV_HOT_TAB_ID);
  }, [
    desktop,
    sendHotBuild,
    crewRef,
    sessionRef,
    ownHotSlugRef,
    setActiveHotTab,
    setHotSessions,
  ]);

  // Settled local changes (main watcher → IPC). Own/following tabs
  // reload; anything else gets the "update available" pill and the
  // frame keeps showing the snapshot it had. While publishing, a local
  // change re-announces the new buildId (rate-limited ≥5s).
  useEffect(() => {
    if (!desktop) return;
    return desktop.onHotChanged((changed) => {
      if (changed.crewId !== crewRef.current.id) return;
      const slug = changed.slug;
      const own = ownHotRef.current;
      if (own && own.slug === slug) {
        setOwnHot((prev) =>
          prev ? { ...prev, buildId: changed.buildId } : prev,
        );
        setHotSessions((prev) =>
          prev[slug]
            ? {
                ...prev,
                [slug]: {
                  ...prev[slug],
                  buildId: changed.buildId,
                  displayedBuildId: changed.buildId,
                },
              }
            : prev,
        );
        if (Date.now() - lastHotAnnounceRef.current >= 5000) {
          announceOwnHot(slug, changed.buildId);
        }
        return;
      }
      applyPeerHotChange(changed);
    });
  }, [
    desktop,
    announceOwnHot,
    applyPeerHotChange,
    crewRef,
    ownHotRef,
    setHotSessions,
  ]);

  // Re-announce our published build periodically while in a channel
  // (join-instant-only announcements are lossy for later joiners).
  useEffect(() => {
    if (!ownHot) return;
    const interval = window.setInterval(() => {
      const cur = ownHotRef.current;
      if (cur) announceOwnHot(cur.slug, cur.buildId);
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [ownHot !== null, announceOwnHot]); // eslint-disable-line react-hooks/exhaustive-deps

  // Detection assist (v1 agent flow): while the panel is open on a code
  // channel, a settled change in this device's designated/convention
  // dir for our topic raises the "new build detected" pill — nothing is
  // announced until the member clicks Hotload (explicit publish gate).
  useEffect(() => {
    if (!desktop || channel?.mode !== "code") return;
    const slug = topic;
    if (!LIVE_PREVIEW_TOPIC_RE.test(slug)) return;
    let cancelled = false;
    let lastSeen: string | null | undefined;
    const roomOutputDir = roomOutputDirFor(channel.id);
    const tick = async () => {
      try {
        const h = await desktop.hashHotBuild(
          crewId,
          slug,
          undefined,
          channel.id,
          roomOutputDir,
        );
        if (cancelled || !h.ok) return;
        if (lastSeen === undefined) {
          lastSeen = h.buildId;
          return;
        }
        if (h.buildId !== lastSeen && !ownHotRef.current) {
          setHotDetectedBuildId(h.buildId);
        }
        if (ownHotRef.current && h.buildId === ownHotRef.current.buildId) {
          setHotDetectedBuildId(null);
        }
        lastSeen = h.buildId;
      } catch {
        // No local copy yet: nothing to detect.
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 4000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [
    desktop,
    crewId,
    channel?.id,
    channel?.mode,
    topic,
    roomOutputDirFor,
    ownHotRef,
  ]);

  // Stop hotload sessions + clear ephemeral hotload state (leave).
  // `keepOwn`: our own build stays up, and is announced again on the next join.
  const stopAllHotSessions = useCallback(({ keepOwn = false } = {}) => {
    const kept = keepOwn ? ownHotRef.current?.slug : undefined;
    if (desktop) {
      const slugs = new Set([
        ...Object.keys(hotSessionsRef.current),
        ...(ownHotRef.current ? [ownHotRef.current.slug] : []),
      ]);
      for (const slug of slugs) {
        if (slug === kept) continue;
        void desktop.stopHotBuild(crewRef.current.id, slug).catch(() => {});
      }
    }
    if (kept) {
      setHotSessions((prev) => (prev[kept] ? { [kept]: prev[kept] } : {}));
    } else {
      ownHotSlugRef.current = null;
      setOwnHot(null);
      setHotSessions({});
    }
    clearPeerHotBuilds();
    setHotDetectedBuildId(null);
    setActiveHotTab(DEV_HOT_TAB_ID);
  }, [
    desktop,
    clearPeerHotBuilds,
    crewRef,
    hotSessionsRef,
    ownHotRef,
    ownHotSlugRef,
    setActiveHotTab,
    setHotSessions,
  ]);

  return {
    ownHot,
    ownHotRef,
    hotloadBusy,
    hotDetectedBuildId,
    announceOwnHot,
    publishOwnHot,
    buildingPublish,
    buildPublishError,
    buildPublishOutput,
    buildAndPublishOwnHot,
    stopOwnHot,
    stopAllHotSessions,
  };
}
