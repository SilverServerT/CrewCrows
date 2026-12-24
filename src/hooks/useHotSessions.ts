import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { Channel } from "../config";
import type { Crew } from "../lib/crews";
import { DEV_HOT_TAB_ID } from "../lib/hotload";

/** A local preview server for one topic slug, on this device. */
export type HotSessions = Record<
  string,
  {
    url: string;
    port: number;
    buildId: string;
    displayedBuildId: string;
    slug: string;
    /** Peer build key to the build id its tab was opened with. */
    openedFor?: Record<string, string>;
  }
>;

/** Live build state that our own build and other people's builds share. */
export function useHotSessions({
  crewRef,
  customChannelsRef,
}: {
  crewRef: RefObject<Crew>;
  customChannelsRef: RefObject<Channel[]>;
}) {
  const [hotSessions, setHotSessions] = useState<HotSessions>({});
  const hotSessionsRef = useRef(hotSessions);
  useEffect(() => {
    hotSessionsRef.current = hotSessions;
  }, [hotSessions]);
  // The topic we publish. Set before the start, so peers cannot replace it.
  const ownHotSlugRef = useRef<string | null>(null);
  const [activeHotTab, setActiveHotTab] = useState(DEV_HOT_TAB_ID);
  const activeHotTabRef = useRef(activeHotTab);
  useEffect(() => {
    activeHotTabRef.current = activeHotTab;
  }, [activeHotTab]);
  const [hotloadError, setHotloadError] = useState<string | null>(null);

  const roomOutputDirFor = useCallback(
    (channelId: string | null | undefined): string => {
      if (!channelId) return "";
      const room = [
        ...crewRef.current.channels,
        ...customChannelsRef.current,
      ].find((c) => c.id === channelId);
      return room?.project?.outputDir ?? "";
    },
    [crewRef, customChannelsRef],
  );

  return {
    hotSessions,
    setHotSessions,
    hotSessionsRef,
    ownHotSlugRef,
    activeHotTab,
    setActiveHotTab,
    activeHotTabRef,
    hotloadError,
    setHotloadError,
    roomOutputDirFor,
  };
}
