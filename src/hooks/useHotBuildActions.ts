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
import {
  dropSession,
  ensureHotSession,
  reloadOpened,
  showOpened,
} from "../lib/hotSessions";
import type { Session } from "../lib/invite";
import type { VdoBridge } from "../lib/vdo";

const OWN_TOPIC_NOTICE =
  "You're publishing your own build under this topic. Stop publishing to open theirs.";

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
  ownHotSlugRef,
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
  ownHotSlugRef: RefObject<string | null>;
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
        const cid = channelIdRef.current;
        const outcome = await ensureHotSession({
          slug: hb.topic,
          buildId: hb.buildId,
          sessionsRef: hotSessionsRef,
          ownSlugRef: ownHotSlugRef,
          start: () =>
            desktop.startHotBuild(
              crewRef.current.id,
              hb.topic,
              undefined,
              cid ?? "",
              roomOutputDirFor(cid),
            ),
          stop: () => desktop.stopHotBuild(crewRef.current.id, hb.topic),
        });
        if (outcome.kind === "own") {
          setMediaNotice(OWN_TOPIC_NOTICE);
          setActiveHotTab(tabId);
          return false;
        }
        if (outcome.kind === "failed") {
          setHotSessions((prev) => dropSession(prev, hb.topic));
          setHotPills((prev) => ({ ...prev, [tabId]: "sync needed" }));
          setMediaNotice(
            "Sync needed — your local copy doesn't match this build yet. Sync your clone (git sync), then Open again.",
          );
          setActiveHotTab(tabId);
          return false;
        }
        setHotSessions((prev) =>
          showOpened(prev, hb.topic, key, hb.buildId, outcome.started),
        );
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
      ownHotSlugRef,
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
      try {
        const cid = channelIdRef.current;
        const outcome = await ensureHotSession({
          slug: entry.topic,
          buildId: entry.buildId,
          sessionsRef: hotSessionsRef,
          ownSlugRef: ownHotSlugRef,
          start: () =>
            desktop.startHotBuild(
              crewRef.current.id,
              entry.topic,
              undefined,
              cid ?? "",
              roomOutputDirFor(cid),
            ),
          stop: () => desktop.stopHotBuild(crewRef.current.id, entry.topic),
        });
        if (outcome.kind === "own") {
          setMediaNotice(OWN_TOPIC_NOTICE);
          return;
        }
        if (outcome.kind === "failed") {
          setHotSessions((prev) => dropSession(prev, entry.topic));
          return;
        }
        setHotSessions((prev) =>
          showOpened(prev, entry.topic, key, entry.buildId, outcome.started),
        );
      } catch {
        // The pill stays.
        return;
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
      ownHotSlugRef,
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
    // Reloading a peer's tab shows the latest local snapshot, if it is theirs.
    const entry = Object.values(hotBuildsRef.current).find(
      (b) => foreignHotTabId(b.from, b.topic) === tabId,
    );
    if (!entry) return;
    const key = hotBuildKey(entry.from, entry.topic);
    setHotSessions((prev) =>
      reloadOpened(prev, entry.topic, key, entry.buildId),
    );
  }, [hotBuildsRef, setHotSessions]);

  return {
    hotReloadNonces,
    openHotBuild,
    onHotPillClick,
    toggleHotFollowTab,
    reloadHotTab,
  };
}
