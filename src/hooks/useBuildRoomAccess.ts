import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { Channel } from "../config";
import {
  getBuildRoomAccess,
  loadBuildRoomAccess,
  saveBuildRoomAccess,
  setBuildRoomAccess,
  type BuildRoomAgentAccess,
  type BuildRoomAccessMap,
} from "../lib/buildRoomAccess";
import type { Crew } from "../lib/crews";

type Options = {
  crewId: string;
  channel: Channel | null;
  channelIdRef: RefObject<string | null>;
  crewRef: RefObject<Crew>;
};

/** What agents may do with each room's repo on this device. Never synced. */
export function useBuildRoomAccess({
  crewId,
  channel,
  channelIdRef,
  crewRef,
}: Options) {
  const [buildRoomAccessMap, setBuildRoomAccessMap] =
    useState<BuildRoomAccessMap>(() => loadBuildRoomAccess());
  const buildRoomAccessRef = useRef(buildRoomAccessMap);
  useEffect(() => {
    buildRoomAccessRef.current = buildRoomAccessMap;
  }, [buildRoomAccessMap]);
  const activeRoomAccess: BuildRoomAgentAccess =
    channel?.mode === "code"
      ? getBuildRoomAccess(buildRoomAccessMap, crewId, channel.id)
      : { read: false, write: false, allowRemoteWrite: false };
  const setActiveRoomAccess = useCallback((next: BuildRoomAgentAccess) => {
    const channelId = channelIdRef.current;
    if (!channelId) return;
    setBuildRoomAccessMap((prev) => {
      const map = setBuildRoomAccess(
        prev,
        crewRef.current.id,
        channelId,
        next,
      );
      saveBuildRoomAccess(map);
      return map;
    });
  }, [channelIdRef, crewRef]);

  return { activeRoomAccess, setActiveRoomAccess, buildRoomAccessRef };
}
