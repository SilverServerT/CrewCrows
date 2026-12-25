import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { HotSessions } from "./useHotSessions";
import { IdDedupe } from "../lib/agentJobs";
import type { ChatEntry } from "../lib/chatHistory";
import type { Crew } from "../lib/crews";
import type { CrewDesktop, HotChanged } from "../lib/desktop";
import {
  buildIdMatches,
  foreignHotTabId,
  hotBuildKey,
  loadHotFollowPrefs,
  saveHotFollowPrefs,
  type CrewHotBuild,
  type CrewHotViewing,
  type HotFollowPrefs,
} from "../lib/hotload";
import {
  applyLocalChange,
  dropSession,
  ensureHotSession,
  showOpened,
} from "../lib/hotSessions";
import type { HotLocal } from "../lib/hotTabs";
import type { Session } from "../lib/invite";
import { BUILD_CHECK_LIMIT, createRateLimit, MAX_NAMED_ENTRIES, withNewest } from "../lib/peerLimits";

/**
 * Live builds other people announce: what arrived, this device's own copy of
 * each, follow choices, pills and viewer names. Announcements are untrusted
 * and only carry identity; the bytes served are always the local ones.
 */
export function usePeerHotBuilds({
  desktop,
  channelIdRef,
  crewRef,
  sessionRef,
  appendChat,
  hotSessionsRef,
  setHotSessions,
  ownHotSlugRef,
  activeHotTabRef,
  roomOutputDirFor,
}: {
  desktop: CrewDesktop | null;
  channelIdRef: RefObject<string | null>;
  crewRef: RefObject<Crew>;
  sessionRef: RefObject<Session>;
  appendChat: (entry: Omit<ChatEntry, "id">, channelId: string) => void;
  // From useHotSessions.
  hotSessionsRef: RefObject<HotSessions>;
  setHotSessions: Dispatch<SetStateAction<HotSessions>>;
  ownHotSlugRef: RefObject<string | null>;
  activeHotTabRef: RefObject<string>;
  roomOutputDirFor: (channelId: string | null | undefined) => string;
}) {
  const [hotBuilds, setHotBuilds] = useState<Record<string, CrewHotBuild>>({});
  const [hotLocal, setHotLocal] = useState<HotLocal>({});
  const [hotFollow, setHotFollowState] = useState<HotFollowPrefs>(() =>
    loadHotFollowPrefs(),
  );
  const hotFollowRef = useRef(hotFollow);
  useEffect(() => {
    hotFollowRef.current = hotFollow;
  }, [hotFollow]);
  const setHotFollow = useCallback((key: string, value: boolean) => {
    setHotFollowState((prev) => {
      const next: HotFollowPrefs = {
        follow: { ...prev.follow, [key]: value },
      };
      saveHotFollowPrefs(next);
      return next;
    });
  }, []);
  const [hotPills, setHotPills] = useState<Record<string, string>>({});
  const [hotViewing, setHotViewing] = useState<Record<string, string[]>>({});
  const hotBuildsRef = useRef(hotBuilds);
  useEffect(() => {
    hotBuildsRef.current = hotBuilds;
  }, [hotBuilds]);
  const hotDedupeRef = useRef(new IdDedupe());
  // Checking reads the whole output folder of this device.
  const mayCheckBuildRef = useRef(createRateLimit(BUILD_CHECK_LIMIT));

  const refreshHotLocal = useCallback(
    async (from: string, topic: string): Promise<string | null> => {
      if (!desktop) return null;
      const key = hotBuildKey(from, topic);
      let localId: string | null = null;
      try {
        const cid = channelIdRef.current;
        const h = await desktop.hashHotBuild(
          crewRef.current.id,
          topic,
          undefined,
          cid ?? "",
          roomOutputDirFor(cid),
        );
        if (h.ok) localId = h.buildId;
      } catch {
        localId = null;
      }
      setHotLocal((prev) =>
        withNewest(prev, key, { buildId: localId, hasLocal: localId !== null }),
      );
      return localId;
    },
    [desktop, roomOutputDirFor, channelIdRef, crewRef],
  );

  const receiveHotBuild = useCallback(
    (build: CrewHotBuild) => {
      if (build.from === sessionRef.current.displayName) return;
      const key = hotBuildKey(build.from, build.topic);
      const tabId = foreignHotTabId(build.from, build.topic);
      const isNew = hotDedupeRef.current.add(
        `${key}:${build.buildId}:${build.action}`,
      );
      setHotBuilds((prev) => withNewest(prev, key, build));
      const channelId = channelIdRef.current;
      if (build.action === "unpublish") {
        if (isNew && channelId) {
          appendChat(
            {
              text: `${build.from} stopped hotloading`,
              from: build.from,
              self: false,
              time: build.ts,
            },
            channelId,
          );
        }
        setHotPills((prev) => {
          const next = { ...prev };
          delete next[tabId];
          return next;
        });
        return;
      }
      if (isNew && channelId) {
        appendChat(
          {
            text: `${build.from} hotloaded a build — ${build.title || build.topic}`,
            from: build.from,
            self: false,
            time: build.ts,
            hotBuild: {
              from: build.from,
              topic: build.topic,
              buildId: build.buildId,
              title: build.title,
            },
          },
          channelId,
        );
      }
      // Counted apart, so others' builds can't hold up one the owner follows.
      const group = hotFollowRef.current.follow[key] ? "followed" : "other";
      if (!mayCheckBuildRef.current(group)) return;
      // Verify the local replica; a follower lands on a new buildId
      // only when it verifies (paused-mismatch otherwise, pill shown).
      void (async () => {
        const localId = await refreshHotLocal(build.from, build.topic);
        const following = hotFollowRef.current.follow[key] === true;
        if (buildIdMatches(localId, build.buildId)) {
          const sess = hotSessionsRef.current[build.topic];
          const take =
            following ||
            (activeHotTabRef.current === tabId &&
              sess?.openedFor?.[key] !== undefined);
          if (!take) {
            if (sess) {
              setHotPills((prev) => ({
                ...prev,
                [tabId]: "update available",
              }));
            }
          } else if (desktop) {
            try {
              const cid = channelIdRef.current;
              const outcome = await ensureHotSession({
                slug: build.topic,
                buildId: build.buildId,
                sessionsRef: hotSessionsRef,
                ownSlugRef: ownHotSlugRef,
                start: () =>
                  desktop.startHotBuild(
                    crewRef.current.id,
                    build.topic,
                    undefined,
                    cid ?? "",
                    roomOutputDirFor(cid),
                  ),
                stop: () =>
                  desktop.stopHotBuild(crewRef.current.id, build.topic),
              });
              if (outcome.kind === "failed") {
                setHotSessions((prev) => dropSession(prev, build.topic));
              }
              if (outcome.kind === "ready") {
                setHotSessions((prev) =>
                  showOpened(
                    prev,
                    build.topic,
                    key,
                    build.buildId,
                    outcome.started,
                  ),
                );
                setHotPills((prev) => {
                  const next = { ...prev };
                  delete next[tabId];
                  return next;
                });
              }
            } catch {
              // Pill/state below still surfaces the mismatch honestly.
            }
          }
        } else {
          setHotPills((prev) => ({
            ...prev,
            [tabId]: following
              ? "update available — sync needed"
              : "sync needed",
          }));
        }
      })();
    },
    [
      appendChat,
      desktop,
      refreshHotLocal,
      roomOutputDirFor,
      hotSessionsRef,
      ownHotSlugRef,
      activeHotTabRef,
      setHotSessions,
      channelIdRef,
      crewRef,
      sessionRef,
    ],
  );

  const receiveHotViewing = useCallback((viewing: CrewHotViewing) => {
    if (viewing.builder !== sessionRef.current.displayName) return;
    if (viewing.from === sessionRef.current.displayName) return;
    const key = hotBuildKey(viewing.builder, viewing.topic);
    setHotViewing((prev) => {
      const names = prev[key] ?? [];
      if (names.includes(viewing.from)) return prev;
      return withNewest(prev, key, [...names, viewing.from].slice(-MAX_NAMED_ENTRIES));
    });
  }, [sessionRef]);

  // Announced builds and what this device knows about them.
  const clearPeerHotBuilds = useCallback(() => {
    setHotBuilds({});
    setHotLocal({});
    setHotPills({});
    setHotViewing({});
  }, []);

  // The part of a settled local change that concerns other people's builds.
  const applyPeerHotChange = useCallback((changed: HotChanged) => {
    const slug = changed.slug;
    setHotLocal((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(next)) {
        if (key.endsWith(`:${slug}`)) {
          next[key] = { buildId: changed.buildId, hasLocal: true };
        }
      }
      return next;
    });
    const builders = Object.values(hotBuildsRef.current).filter(
      (b) => b.topic === slug && b.action === "publish",
    );
    for (const b of builders) {
      const key = hotBuildKey(b.from, b.topic);
      const tabId = foreignHotTabId(b.from, b.topic);
      const following = hotFollowRef.current.follow[key] === true;
      if (following || activeHotTabRef.current === tabId) {
        if (buildIdMatches(changed.buildId, b.buildId)) {
          setHotPills((prev) => {
            const next = { ...prev };
            delete next[tabId];
            return next;
          });
        } else {
          setHotPills((prev) => ({
            ...prev,
            [tabId]: "local differs from announced build",
          }));
        }
      } else {
        setHotPills((prev) => ({
          ...prev,
          [tabId]: "update available",
        }));
      }
    }
    const viewers = builders.map((b) => {
      const key = hotBuildKey(b.from, b.topic);
      return {
        key,
        buildId: b.buildId,
        following: hotFollowRef.current.follow[key] === true,
        active: activeHotTabRef.current === foreignHotTabId(b.from, b.topic),
      };
    });
    setHotSessions((prev) =>
      applyLocalChange(prev, slug, changed.buildId, viewers),
    );
  }, [activeHotTabRef, setHotSessions]);

  return {
    hotBuilds,
    hotBuildsRef,
    hotLocal,
    hotPills,
    setHotPills,
    hotFollow,
    hotFollowRef,
    setHotFollow,
    hotViewing,
    refreshHotLocal,
    receiveHotBuild,
    receiveHotViewing,
    applyPeerHotChange,
    clearPeerHotBuilds,
  };
}
