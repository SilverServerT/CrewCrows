import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { HotSessions } from "./useHotSessions";
import type { Crew } from "../lib/crews";
import type { CrewDesktop } from "../lib/desktop";
import {
  buildCrewHotViewing,
  buildIdMatches,
  foreignHotTabId,
  hotBuildKey,
  type CrewHotBuild,
  type HotBuildCard,
  type HotFollowPrefs,
} from "../lib/hotload";
import type { Session } from "../lib/invite";
import type { VdoBridge } from "../lib/vdo";

/**
 * What a member clicks on live builds: open, update, follow and reload. Only
 * this device's own copy is ever started, and only when its hash matches.
 */
export function useHotBuildActions({
  desktop,
  bridgeRef,
  channelIdRef,
  crewRef,
  sessionRef,
  setMediaNotice,
  hotSessionsRef,
  setHotSessions,
  setActiveHotTab,
  setHotloadError,
  roomOutputDirFor,
  hotBuildsRef,
  hotFollowRef,
  setHotFollow,
  setHotPills,
  refreshHotLocal,
}: {
  desktop: CrewDesktop | null;
  bridgeRef: RefObject<VdoBridge | null>;
  channelIdRef: RefObject<string | null>;
  crewRef: RefObject<Crew>;
  sessionRef: RefObject<Session>;
  setMediaNotice: Dispatch<SetStateAction<string | null>>;
  // From useHotSessions.
  hotSessionsRef: RefObject<HotSessions>;
  setHotSessions: Dispatch<SetStateAction<HotSessions>>;
  setActiveHotTab: Dispatch<SetStateAction<string>>;
  setHotloadError: Dispatch<SetStateAction<string | null>>;
  roomOutputDirFor: (channelId: string | null | undefined) => string;
  // From usePeerHotBuilds.
  hotBuildsRef: RefObject<Record<string, CrewHotBuild>>;
  hotFollowRef: RefObject<HotFollowPrefs>;
  setHotFollow: (key: string, value: boolean) => void;
  setHotPills: Dispatch<SetStateAction<Record<string, string>>>;
  refreshHotLocal: (from: string, topic: string) => Promise<string | null>;
}) {
  const [hotReloadNonces, setHotReloadNonces] = useState<
    Record<string, number>
  >({});
  const hotViewingSentRef = useRef<Record<string, number>>({});

  const sendHotViewing = useCallback((builder: string, topic: string) => {
    const key = hotBuildKey(builder, topic);
    const now = Date.now();
    if (now - (hotViewingSentRef.current[key] ?? 0) < 5000) return;
    hotViewingSentRef.current[key] = now;
    const env = buildCrewHotViewing({
      from: sessionRef.current.displayName,
      builder,
      topic,
    });
    if (!env) return;
    try {
      bridgeRef.current?.send({ sendData: { crewHotViewing: env } });
    } catch {
      // Best-effort presence.
    }
  }, [bridgeRef, sessionRef]);

  const openHotBuild = useCallback(
    async (hb: HotBuildCard): Promise<boolean> => {
      if (!desktop) return false;
      const key = hotBuildKey(hb.from, hb.topic);
      const tabId = foreignHotTabId(hb.from, hb.topic);
      setHotloadError(null);
      const localId = await refreshHotLocal(hb.from, hb.topic);
      if (!buildIdMatches(localId, hb.buildId)) {
        setHotPills((prev) => ({ ...prev, [tabId]: "sync needed" }));
        setMediaNotice(
          "Sync needed — your local copy doesn't match this build yet. Sync your clone (git sync), then Open again.",
        );
        setActiveHotTab(tabId);
        return false;
      }
      try {
        const existing = hotSessionsRef.current[hb.topic];
        if (existing && buildIdMatches(existing.buildId, hb.buildId)) {
          setHotSessions((prev) => ({
            ...prev,
            [hb.topic]: { ...existing, displayedBuildId: hb.buildId },
          }));
        } else {
          const cid = channelIdRef.current;
          const result = await desktop.startHotBuild(
            crewRef.current.id,
            hb.topic,
            undefined,
            cid ?? "",
            roomOutputDirFor(cid),
          );
          if (
            !result.ok ||
            !result.session ||
            !buildIdMatches(result.session.buildId, hb.buildId)
          ) {
            try {
              await desktop.stopHotBuild(crewRef.current.id, hb.topic);
            } catch {
              // Nothing was opened either way.
            }
            setHotPills((prev) => ({ ...prev, [tabId]: "sync needed" }));
            setMediaNotice(
              "Sync needed — your local copy doesn't match this build yet. Sync your clone (git sync), then Open again.",
            );
            setActiveHotTab(tabId);
            return false;
          }
          const s = result.session;
          setHotSessions((prev) => ({
            ...prev,
            [hb.topic]: {
              url: s.url,
              port: s.port,
              buildId: s.buildId,
              displayedBuildId: s.buildId,
              slug: hb.topic,
            },
          }));
        }
        // The Open click is the follow consent (design §2.3).
        setHotFollow(key, true);
        setHotPills((prev) => {
          const next = { ...prev };
          delete next[tabId];
          return next;
        });
        setActiveHotTab(tabId);
        sendHotViewing(hb.from, hb.topic);
        return true;
      } catch {
        setHotPills((prev) => ({ ...prev, [tabId]: "sync needed" }));
        setActiveHotTab(tabId);
        return false;
      }
    },
    [
      desktop,
      refreshHotLocal,
      roomOutputDirFor,
      setHotFollow,
      sendHotViewing,
      hotSessionsRef,
      setHotSessions,
      setHotloadError,
      setActiveHotTab,
      channelIdRef,
      crewRef,
      setMediaNotice,
      setHotPills,
    ],
  );

  const onHotPillClick = useCallback(
    async (tabId: string) => {
      const entry = Object.values(hotBuildsRef.current).find(
        (b) => foreignHotTabId(b.from, b.topic) === tabId,
      );
      if (!entry || entry.action !== "publish" || !desktop) return;
      const key = hotBuildKey(entry.from, entry.topic);
      const localId = await refreshHotLocal(entry.from, entry.topic);
      if (!buildIdMatches(localId, entry.buildId)) {
        setHotPills((prev) => ({ ...prev, [tabId]: "sync needed" }));
        setMediaNotice(
          "Sync needed — your local copy doesn't match this build yet. Sync your clone (git sync), then try the update again.",
        );
        return;
      }
      const sess = hotSessionsRef.current[entry.topic];
      if (sess) {
        setHotSessions((prev) =>
          prev[entry.topic]
            ? {
                ...prev,
                [entry.topic]: {
                  ...prev[entry.topic],
                  buildId: entry.buildId,
                  displayedBuildId: entry.buildId,
                },
              }
            : prev,
        );
      } else {
        try {
          const cid = channelIdRef.current;
          const result = await desktop.startHotBuild(
            crewRef.current.id,
            entry.topic,
            undefined,
            cid ?? "",
            roomOutputDirFor(cid),
          );
          if (
            result.ok &&
            result.session &&
            buildIdMatches(result.session.buildId, entry.buildId)
          ) {
            const s = result.session;
            setHotSessions((prev) => ({
              ...prev,
              [entry.topic]: {
                url: s.url,
                port: s.port,
                buildId: s.buildId,
                displayedBuildId: s.buildId,
                slug: entry.topic,
              },
            }));
          }
        } catch {
          // Pill stays below.
        }
      }
      // The update click is consent to follow this builder again.
      setHotFollow(key, true);
      setHotPills((prev) => {
        const next = { ...prev };
        delete next[tabId];
        return next;
      });
      setActiveHotTab(tabId);
      sendHotViewing(entry.from, entry.topic);
    },
    [
      desktop,
      refreshHotLocal,
      roomOutputDirFor,
      setHotFollow,
      sendHotViewing,
      hotSessionsRef,
      setHotSessions,
      setActiveHotTab,
      channelIdRef,
      crewRef,
      setMediaNotice,
      hotBuildsRef,
      setHotPills,
    ],
  );

  const toggleHotFollowTab = useCallback(
    (tabId: string) => {
      const entry = Object.values(hotBuildsRef.current).find(
        (b) => foreignHotTabId(b.from, b.topic) === tabId,
      );
      if (!entry) return;
      const key = hotBuildKey(entry.from, entry.topic);
      setHotFollow(key, hotFollowRef.current.follow[key] !== true);
    },
    [setHotFollow, hotBuildsRef, hotFollowRef],
  );

  const reloadHotTab = useCallback((tabId: string) => {
    setHotReloadNonces((prev) => ({
      ...prev,
      [tabId]: (prev[tabId] ?? 0) + 1,
    }));
    // Manual reload shows the latest local snapshot of that slug.
    const slug =
      tabId.startsWith("own:")
        ? tabId.slice(4)
        : Object.values(hotBuildsRef.current).find(
            (b) => foreignHotTabId(b.from, b.topic) === tabId,
          )?.topic;
    if (slug) {
      const sess = hotSessionsRef.current[slug];
      if (sess) {
        setHotSessions((prev) =>
          prev[slug]
            ? {
                ...prev,
                [slug]: { ...prev[slug], displayedBuildId: prev[slug].buildId },
              }
            : prev,
        );
      }
    }
  }, [hotBuildsRef, hotSessionsRef, setHotSessions]);

  return {
    hotReloadNonces,
    openHotBuild,
    onHotPillClick,
    toggleHotFollowTab,
    reloadHotTab,
  };
}
