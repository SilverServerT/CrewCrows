import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { Channel } from "../config";
import type { Crew } from "../lib/crews";
import type { Session } from "../lib/invite";
import {
  buildCrewRoomCatalog,
  mergeRoomCatalog,
  type CrewRoomCatalog,
} from "../lib/roomCatalog";
import type { VdoBridge } from "../lib/vdo";

/** Rooms the crew added, with a ref that edits update before the render. */
export function useCustomChannels(initial: Channel[]) {
  const [customChannels, setCustomChannels] = useState<Channel[]>(initial);
  const customChannelsRef = useRef<Channel[]>(customChannels);
  useEffect(() => {
    customChannelsRef.current = customChannels;
  }, [customChannels]);
  return { customChannels, setCustomChannels, customChannelsRef };
}

type Options = {
  crewChannels: Channel[];
  customChannels: Channel[];
  setCustomChannels: Dispatch<SetStateAction<Channel[]>>;
  customChannelsRef: RefObject<Channel[]>;
  connected: boolean;
  bridgeRef: RefObject<VdoBridge | null>;
  channelsRef: RefObject<Channel[]>;
  sessionRef: RefObject<Session>;
  crewRef: RefObject<Crew>;
  onUpdateCrew: (crew: Crew) => void;
};

/** Room list shared with the crew, and saving it. */
export function useRoomCatalog({
  crewChannels,
  customChannels,
  setCustomChannels,
  customChannelsRef,
  connected,
  bridgeRef,
  channelsRef,
  sessionRef,
  crewRef,
  onUpdateCrew,
}: Options) {
  // Live room catalog sync: announce rooms on join/change; add rooms that
  // others have and this device does not.
  const sendRoomCatalog = useCallback((roomsOverride?: Channel[]) => {
    const rooms = roomsOverride ?? channelsRef.current;
    const catalog = buildCrewRoomCatalog({
      from: sessionRef.current.displayName,
      rooms: rooms.map((c) => ({
        id: c.id,
        name: c.name,
        mode: c.mode,
        ...(c.preset ? { preset: c.preset } : {}),
      })),
    });
    if (!catalog) return;
    try {
      bridgeRef.current?.send({ sendData: { crewRooms: catalog } });
    } catch {
      // Transport not ready yet; re-announced on join/change/interval.
    }
  }, [bridgeRef, channelsRef, sessionRef]);

  const roomsCatalogSig = useMemo(
    () =>
      JSON.stringify(
        [
          ...crewChannels,
          ...customChannels.filter(
            (c) => !crewChannels.some((cfg) => cfg.id === c.id),
          ),
        ].map((c) => [
          c.id,
          c.name,
          c.mode,
          c.preset ?? "",
        ]),
      ),
    [crewChannels, customChannels],
  );
  const lastRoomCatalogSigRef = useRef("");
  useEffect(() => {
    if (!connected) {
      lastRoomCatalogSigRef.current = "";
      return;
    }
    if (lastRoomCatalogSigRef.current !== roomsCatalogSig) {
      lastRoomCatalogSigRef.current = roomsCatalogSig;
      sendRoomCatalog();
    }
    // Reaches every room of the crew. Re-announce periodically while
    // connected, so late joiners get the current rooms without
    // needing a change event.
    const interval = window.setInterval(() => sendRoomCatalog(), 10_000);
    return () => window.clearInterval(interval);
  }, [connected, roomsCatalogSig, sendRoomCatalog]);

  const receiveRoomCatalog = useCallback(
    (catalog: CrewRoomCatalog) => {
      if (catalog.from === sessionRef.current.displayName) return;
      const current = crewRef.current;
      const merged = mergeRoomCatalog(
        {
          channels: current.channels,
          customChannels: customChannelsRef.current,
        },
        catalog,
      );
      if (!merged.changed) return;
      customChannelsRef.current = merged.customChannels;
      setCustomChannels(merged.customChannels);
      // The ref otherwise refreshes on render: too late for the next edit.
      const nextCrew: Crew = {
        ...current,
        customChannels: merged.customChannels,
      };
      crewRef.current = nextCrew;
      onUpdateCrew(nextCrew);
    },
    [onUpdateCrew, sessionRef, crewRef, customChannelsRef, setCustomChannels],
  );

  const persistCustomChannels = useCallback(
    (next: Channel[]) => {
      // A catalog may arrive before the next render.
      const nextCrew: Crew = { ...crewRef.current, customChannels: next };
      customChannelsRef.current = next;
      crewRef.current = nextCrew;
      setCustomChannels(next);
      onUpdateCrew(nextCrew);
    },
    [onUpdateCrew, crewRef, customChannelsRef, setCustomChannels],
  );

  // A (re)join into a group must always announce: reset the dedupe sig.
  const announceRoomCatalog = useCallback(
    () => {
      lastRoomCatalogSigRef.current = "";
      sendRoomCatalog();
    },
    [sendRoomCatalog],
  );

  return {
    sendRoomCatalog,
    announceRoomCatalog,
    receiveRoomCatalog,
    persistCustomChannels,
  };
}
