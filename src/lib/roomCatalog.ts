import {
  isUsableRoomId,
  parseChannelMode,
  type Channel,
  type ChannelMode,
  type ChannelPreset,
} from "../config";
import { isChannelPreset } from "./roomPresets";
import { peerTime } from "./peerTime";

export type RoomCatalogEntry = {
  id: string;
  name: string;
  mode: ChannelMode;
  preset?: ChannelPreset;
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

function parseRoomEntry(value: unknown): RoomCatalogEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const e = value as Record<string, unknown>;
  if (typeof e.id !== "string" || typeof e.name !== "string") return null;
  const id = e.id.trim();
  const name = e.name.trim();
  if (!isUsableRoomId(id) || id.length > ROOM_ID_MAX_LENGTH) return null;
  if (!name || name.length > ROOM_NAME_MAX_LENGTH) return null;
  const mode = parseChannelMode(e.mode);
  if (!mode) return null;
  const preset = isChannelPreset(e.preset) ? e.preset : undefined;
  return {
    id,
    name,
    mode,
    ...(preset ? { preset } : {}),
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

/**
 * Adds rooms this device does not know. A known room keeps its own name and
 * type, whatever the list says: friends on 1.28 still announce theirs as "code".
 */
export function mergeRoomCatalog(
  local: { channels: Channel[]; customChannels: Channel[] },
  catalog: CrewRoomCatalog,
): { customChannels: Channel[]; changed: boolean } {
  const customChannels = [...local.customChannels];
  const known = new Set(
    [...local.channels, ...customChannels].map((c) => c.id),
  );
  for (const room of catalog.rooms) {
    if (known.has(room.id)) continue;
    // Every message may bring new rooms, and they are stored for good.
    if (local.channels.length + customChannels.length >= MAX_ROOMS) break;
    known.add(room.id);
    customChannels.push({
      id: room.id,
      name: room.name,
      mode: room.mode,
      ...(room.preset ? { preset: room.preset } : {}),
    });
  }
  const changed = customChannels.length > local.customChannels.length;
  return {
    customChannels: changed ? customChannels : local.customChannels,
    changed,
  };
}
