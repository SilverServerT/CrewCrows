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
import type { Channel, RoomProject } from "../config";
import type { Crew } from "../lib/crews";
import type { Session } from "../lib/invite";
import {
  buildCrewRoomCatalog,
  mergeRoomCatalog,
  type CrewRoomCatalog,
  type RoomCommandSuggestions,
} from "../lib/roomCatalog";
import {
  refusedChanges,
  setRefusedChanges,
  sourceKey,
  type ProjectChange,
} from "../lib/projectChange";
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

/** Room list and project settings shared with the crew, and saving them. */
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
  const [roomCommandSuggestions, setRoomCommandSuggestions] = useState<
    Record<string, RoomCommandSuggestions>
  >({});
  const dismissedCommandSuggestionsRef = useRef<Set<string>>(new Set());

  // At most one open question per room. The first stays until it is answered,
  // so what the owner reads cannot change under the button.
  const [projectChanges, setProjectChanges] = useState<
    Record<string, ProjectChange>
  >({});
  const closeProjectChange = useCallback((roomId: string) => {
    setProjectChanges((prev) => {
      if (!prev[roomId]) return prev;
      const next = { ...prev };
      delete next[roomId];
      return next;
    });
  }, []);

  // Live room catalog sync: announce rooms + per-room project configs on
  // join/change; merge incoming additions/config updates (LWW by
  // project.updatedAt). Once a room has a project here, a change to it waits
  // for the owner. Commands always need local approval before running.
  const sendRoomCatalog = useCallback((roomsOverride?: Channel[]) => {
    const rooms = roomsOverride ?? channelsRef.current;
    const catalog = buildCrewRoomCatalog({
      from: sessionRef.current.displayName,
      rooms: rooms.map((c) => ({
        id: c.id,
        name: c.name,
        mode: c.mode,
        ...(c.preset ? { preset: c.preset } : {}),
        ...(c.project ? { project: c.project } : {}),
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
          c.project?.repoUrl ?? "",
          c.project?.defaultBranch ?? "",
          c.project?.buildCommand ?? "",
          c.project?.outputDir ?? "",
          c.project?.verifyCommand ?? "",
          c.project?.updatedAt ?? 0,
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
    // connected, so late joiners get the current rooms/configs without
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
      const asked = merged.projectChanges.filter(
        (change) =>
          !refusedChanges(current.id, change.roomId).includes(
            sourceKey(change.next),
          ),
      );
      if (asked.length > 0) {
        setProjectChanges((prev) => {
          const fresh = asked.filter((change) => !prev[change.roomId]);
          if (fresh.length === 0) return prev;
          return {
            ...prev,
            ...Object.fromEntries(fresh.map((c) => [c.roomId, c])),
          };
        });
      }
      // Peer commands are suggestions only: keep them out of the room
      // project until the owner explicitly accepts them.
      if (merged.suggestions.length > 0) {
        setRoomCommandSuggestions((prev) => {
          let next: Record<string, RoomCommandSuggestions> | null = null;
          for (const suggestion of merged.suggestions) {
            const existingRoom = (next ?? prev)[suggestion.roomId] ?? {};
            const updatedRoom: RoomCommandSuggestions = { ...existingRoom };
            let roomDirty = false;
            for (const field of ["buildCommand", "verifyCommand"] as const) {
              const command = suggestion[field];
              if (!command) continue;
              const dismissKey = `${suggestion.roomId}|${field}|${command}`;
              if (dismissedCommandSuggestionsRef.current.has(dismissKey)) {
                continue;
              }
              const existing = existingRoom[field];
              if (
                existing &&
                existing.command === command &&
                existing.ts >= suggestion.ts
              ) {
                continue;
              }
              updatedRoom[field] = {
                command,
                from: suggestion.from,
                ts: suggestion.ts,
              };
              roomDirty = true;
            }
            if (roomDirty) {
              if (!next) next = { ...prev };
              next[suggestion.roomId] = updatedRoom;
            }
          }
          return next ?? prev;
        });
      }
      if (!merged.changed) return;
      customChannelsRef.current = merged.customChannels;
      setCustomChannels(merged.customChannels);
      // The ref otherwise refreshes on render: too late for the next edit.
      const nextCrew: Crew = {
        ...current,
        channels: merged.channels,
        customChannels: merged.customChannels,
      };
      crewRef.current = nextCrew;
      onUpdateCrew(nextCrew);
    },
    [onUpdateCrew, sessionRef, crewRef, customChannelsRef, setCustomChannels],
  );

  // Per-room project config, shared with the crew as room metadata.
  const updateRoomProject = useCallback(
    (channelId: string, project: RoomProject) => {
      const current = crewRef.current;
      const custom = customChannelsRef.current;
      const isBuiltin = current.channels.some((c) => c.id === channelId);
      const nextChannels = isBuiltin
        ? current.channels.map((c) =>
            c.id === channelId ? { ...c, project } : c,
          )
        : current.channels;
      const nextCustom = isBuiltin
        ? custom
        : custom.map((c) => (c.id === channelId ? { ...c, project } : c));
      customChannelsRef.current = nextCustom;
      setCustomChannels(nextCustom);
      // Announce immediately with the fresh config (same-group peers may
      // not be connected when the post-render effect fires).
      sendRoomCatalog([
        ...nextChannels,
        ...nextCustom.filter(
          (c) => !nextChannels.some((b) => b.id === c.id),
        ),
      ]);
      const nextCrew: Crew = {
        ...current,
        channels: nextChannels,
        customChannels: nextCustom,
      };
      crewRef.current = nextCrew;
      onUpdateCrew(nextCrew);
    },
    [
      onUpdateCrew,
      sendRoomCatalog,
      crewRef,
      customChannelsRef,
      setCustomChannels,
    ],
  );

  /** The owner's own edit: the newest there is, so an open question is over. */
  const saveRoomProject = useCallback(
    (channelId: string, project: RoomProject) => {
      closeProjectChange(channelId);
      updateRoomProject(channelId, project);
    },
    [closeProjectChange, updateRoomProject],
  );

  const roomProjectNow = useCallback(
    (roomId: string) =>
      [...crewRef.current.channels, ...customChannelsRef.current].find(
        (c) => c.id === roomId,
      )?.project,
    [crewRef, customChannelsRef],
  );

  /** Takes over what was shown; the commands stay this device's own. */
  const acceptProjectChange = useCallback(
    (change: ProjectChange) => {
      closeProjectChange(change.roomId);
      const mine = roomProjectNow(change.roomId);
      setRefusedChanges(crewRef.current.id, change.roomId, []);
      updateRoomProject(change.roomId, {
        ...change.next,
        ...(mine?.buildCommand ? { buildCommand: mine.buildCommand } : {}),
        ...(mine?.verifyCommand ? { verifyCommand: mine.verifyCommand } : {}),
        // Their time, not now: this is their change, not a newer one.
        updatedAt: change.ts,
      });
    },
    [closeProjectChange, crewRef, roomProjectNow, updateRoomProject],
  );

  const keepOwnProject = useCallback(
    (change: ProjectChange) => {
      closeProjectChange(change.roomId);
      const crewId = crewRef.current.id;
      const key = sourceKey(change.next);
      setRefusedChanges(crewId, change.roomId, [
        ...refusedChanges(crewId, change.roomId).filter((k) => k !== key),
        key,
      ]);
    },
    [closeProjectChange, crewRef],
  );

  const acceptRoomCommandSuggestion = useCallback(
    (
      channelId: string,
      field: "buildCommand" | "verifyCommand",
      command: string,
    ) => {
      const mine = roomProjectNow(channelId);
      const project: RoomProject = {
        ...mine,
        [field]: command,
        // A newer time would also send this device's address round as the
        // newest, against a change that is still being decided or was refused.
        updatedAt:
          projectChanges[channelId] ||
          refusedChanges(crewRef.current.id, channelId).length > 0
            ? mine?.updatedAt
            : Date.now(),
      };
      updateRoomProject(channelId, project);
      setRoomCommandSuggestions((prev) => {
        const existing = prev[channelId];
        if (!existing) return prev;
        const nextRoom: RoomCommandSuggestions = { ...existing };
        delete nextRoom[field];
        const next = { ...prev };
        if (nextRoom.buildCommand || nextRoom.verifyCommand) {
          next[channelId] = nextRoom;
        } else {
          delete next[channelId];
        }
        return next;
      });
    },
    [updateRoomProject, crewRef, roomProjectNow, projectChanges],
  );

  const dismissRoomCommandSuggestion = useCallback(
    (
      channelId: string,
      field: "buildCommand" | "verifyCommand",
      command: string,
    ) => {
      dismissedCommandSuggestionsRef.current.add(
        `${channelId}|${field}|${command}`,
      );
      setRoomCommandSuggestions((prev) => {
        const existing = prev[channelId];
        if (!existing) return prev;
        const nextRoom: RoomCommandSuggestions = { ...existing };
        delete nextRoom[field];
        const next = { ...prev };
        if (nextRoom.buildCommand || nextRoom.verifyCommand) {
          next[channelId] = nextRoom;
        } else {
          delete next[channelId];
        }
        return next;
      });
    },
    [],
  );

  const persistCustomChannels = useCallback(
    (next: Channel[]) => {
      // Like updateRoomProject: a catalog may arrive before the next render.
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
    roomCommandSuggestions,
    sendRoomCatalog,
    announceRoomCatalog,
    receiveRoomCatalog,
    updateRoomProject: saveRoomProject,
    projectChanges,
    acceptProjectChange,
    keepOwnProject,
    acceptRoomCommandSuggestion,
    dismissRoomCommandSuggestion,
    persistCustomChannels,
  };
}
