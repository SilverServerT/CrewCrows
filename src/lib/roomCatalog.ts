import { projectSource, sourceKey, type ProjectChange } from "./projectChange";
import {
  isUsableRoomId,
  type Channel,
  type ChannelMode,
  type ChannelPreset,
  type RoomProject,
} from "../config";
import { parseRoomProject } from "./roomProject";
import { isChannelPreset } from "./roomPresets";
import { peerTime } from "./peerTime";

export type RoomCatalogEntry = {
  id: string;
  name: string;
  mode: ChannelMode;
  preset?: ChannelPreset;
  project?: RoomProject;
};

export type CrewRoomCatalog = {
  from: string;
  ts: number;
  rooms: RoomCatalogEntry[];
};

const FROM_MAX_LENGTH = 80;
const MAX_ROOMS = 64;
const ROOM_ID_MAX_LENGTH = 64;
const ROOM_NAME_MAX_LENGTH = 80;

function cleanFrom(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isChannelMode(value: unknown): value is ChannelMode {
  return (
    value === "video" ||
    value === "voice" ||
    value === "idle" ||
    value === "code"
  );
}

function parseRoomEntry(value: unknown): RoomCatalogEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const e = value as Record<string, unknown>;
  if (typeof e.id !== "string" || typeof e.name !== "string") return null;
  const id = e.id.trim();
  const name = e.name.trim();
  if (!isUsableRoomId(id) || id.length > ROOM_ID_MAX_LENGTH) return null;
  if (!name || name.length > ROOM_NAME_MAX_LENGTH) return null;
  if (!isChannelMode(e.mode)) return null;
  const project = parseRoomProject(e.project);
  const preset = isChannelPreset(e.preset) ? e.preset : undefined;
  return {
    id,
    name,
    mode: e.mode,
    ...(preset ? { preset } : {}),
    ...(project ? { project } : {}),
  };
}

function parseTs(value: unknown): number | undefined {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0
  ) {
    return undefined;
  }
  return Math.floor(value);
}

function unwrap(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  for (const wrapper of ["dataReceived", "sendData"] as const) {
    const nested = obj[wrapper];
    if (nested && typeof nested === "object") {
      const inner = (nested as Record<string, unknown>).crewRooms;
      if (inner !== undefined) return inner;
    }
  }
  if (obj.crewRooms !== undefined) return obj.crewRooms;
  return value;
}

export function buildCrewRoomCatalog(input: {
  from: string;
  ts?: number;
  rooms: RoomCatalogEntry[];
}): CrewRoomCatalog | null {
  if (!input || typeof input !== "object") return null;
  const from = cleanFrom(input.from);
  if (!from || from.length > FROM_MAX_LENGTH) return null;
  const ts =
    input.ts === undefined ? Date.now() : parseTs(input.ts);
  if (ts === undefined) return null;
  if (!Array.isArray(input.rooms)) return null;
  if (input.rooms.length === 0) return null;
  const seen = new Set<string>();
  const rooms: RoomCatalogEntry[] = [];
  for (const raw of input.rooms.slice(0, MAX_ROOMS)) {
    const entry = parseRoomEntry(raw);
    if (!entry || seen.has(entry.id)) return null;
    seen.add(entry.id);
    rooms.push(entry);
  }
  return { from, ts, rooms };
}

export function parseCrewRoomCatalog(value: unknown): CrewRoomCatalog | null {
  const entry = unwrap(value);
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const e = entry as Record<string, unknown>;
  const from = cleanFrom(e.from);
  if (!from || from.length > FROM_MAX_LENGTH) return null;
  if (parseTs(e.ts) === undefined) return null;
  const ts = parseTs(peerTime(e.ts)) ?? Date.now();
  if (!Array.isArray(e.rooms)) return null;
  const seen = new Set<string>();
  const rooms: RoomCatalogEntry[] = [];
  for (const raw of e.rooms) {
    if (rooms.length >= MAX_ROOMS) break;
    const room = parseRoomEntry(raw);
    if (!room || seen.has(room.id)) continue;
    seen.add(room.id);
    rooms.push(room);
  }
  if (rooms.length === 0) return null;
  return { from, ts, rooms };
}

function newerProject(
  local: RoomProject | undefined,
  incoming: RoomProject,
): boolean {
  const incomingTs = peerTime(incoming.updatedAt);
  if (incomingTs === undefined) return false;
  const localTs = peerTime(local?.updatedAt);
  if (localTs === undefined) return true;
  return incomingTs > localTs;
}

export type RoomCommandSuggestion = {
  roomId: string;
  from: string;
  ts: number;
  buildCommand?: string;
  verifyCommand?: string;
};

export type SuggestedRoomCommand = {
  command: string;
  from: string;
  ts: number;
};

export type RoomCommandSuggestions = {
  buildCommand?: SuggestedRoomCommand;
  verifyCommand?: SuggestedRoomCommand;
};

/**
 * SECURITY: commands from peers are suggestions, never applied automatically.
 * Keep this device's local build/verify command and report incoming ones back
 * so the UI can offer explicit Accept/Dismiss controls.
 */
function mergePeerProject(
  incoming: RoomProject,
  existing: RoomProject | undefined,
  roomId: string,
  from: string,
  ts: number,
  suggestions: RoomCommandSuggestion[],
): RoomProject {
  const {
    buildCommand: incomingBuild,
    verifyCommand: incomingVerify,
    ...metadata
  } = incoming;
  const localBuild = existing?.buildCommand;
  const localVerify = existing?.verifyCommand;
  const suggestion: RoomCommandSuggestion = { roomId, from, ts };
  if (incomingBuild && incomingBuild !== localBuild) {
    suggestion.buildCommand = incomingBuild;
  }
  if (incomingVerify && incomingVerify !== localVerify) {
    suggestion.verifyCommand = incomingVerify;
  }
  if (suggestion.buildCommand || suggestion.verifyCommand) {
    suggestions.push(suggestion);
  }
  return {
    ...metadata,
    ...(localBuild ? { buildCommand: localBuild } : {}),
    ...(localVerify ? { verifyCommand: localVerify } : {}),
  };
}

export function mergeRoomCatalog(
  local: { channels: Channel[]; customChannels: Channel[] },
  catalog: CrewRoomCatalog,
): {
  channels: Channel[];
  customChannels: Channel[];
  changed: boolean;
  suggestions: RoomCommandSuggestion[];
  /** Changes to a project this device already has: the owner decides. */
  projectChanges: ProjectChange[];
} {
  let channels = local.channels;
  let customChannels = local.customChannels;
  let channelsCopied = false;
  let customCopied = false;
  let changed = false;
  const suggestions: RoomCommandSuggestion[] = [];
  const projectChanges: ProjectChange[] = [];

  const findRoom = (
    id: string,
  ): { list: "channels" | "custom"; index: number } | null => {
    const ci = channels.findIndex((c) => c.id === id);
    if (ci >= 0) return { list: "channels", index: ci };
    const ui = customChannels.findIndex((c) => c.id === id);
    if (ui >= 0) return { list: "custom", index: ui };
    return null;
  };

  for (const room of catalog.rooms) {
    const found = findRoom(room.id);
    if (found) {
      if (!room.project) continue;
      const list = found.list === "channels" ? channels : customChannels;
      const existing = list[found.index];
      if (!existing || !newerProject(existing.project, room.project)) continue;
      const project = mergePeerProject(
        room.project,
        existing.project,
        room.id,
        catalog.from,
        room.project.updatedAt ?? catalog.ts,
        suggestions,
      );
      const mine = sourceKey(projectSource(existing.project));
      if (
        mine !== sourceKey({}) &&
        mine !== sourceKey(projectSource(room.project))
      ) {
        projectChanges.push({
          roomId: room.id,
          from: catalog.from,
          ts: room.project.updatedAt ?? catalog.ts,
          next: projectSource(room.project),
        });
        continue;
      }
      const updated: Channel = { ...existing, project };
      if (found.list === "channels") {
        if (!channelsCopied) {
          channels = [...channels];
          channelsCopied = true;
        }
        channels[found.index] = updated;
      } else {
        if (!customCopied) {
          customChannels = [...customChannels];
          customCopied = true;
        }
        customChannels[found.index] = updated;
      }
      changed = true;
      continue;
    }
    // Every message may bring new rooms, and they are stored for good.
    if (channels.length + customChannels.length >= MAX_ROOMS) continue;
    if (!customCopied) {
      customChannels = [...customChannels];
      customCopied = true;
    }
    let project = room.project;
    if (project) {
      const { updatedAt, ...undated } = project;
      if (peerTime(updatedAt) === undefined) project = undated;
      const incomingHasMetadata = Boolean(
        project.repoUrl || project.defaultBranch || project.outputDir,
      );
      const merged = mergePeerProject(
        project,
        undefined,
        room.id,
        catalog.from,
        project.updatedAt ?? catalog.ts,
        suggestions,
      );
      project = incomingHasMetadata ? merged : undefined;
    }
    customChannels.push({
      id: room.id,
      name: room.name,
      mode: room.mode,
      ...(room.preset ? { preset: room.preset } : {}),
      ...(project ? { project } : {}),
    });
    changed = true;
  }

  return { channels, customChannels, changed, suggestions, projectChanges };
}
