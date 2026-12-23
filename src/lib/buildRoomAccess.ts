/**
 * Device-local, owner-controlled permission switches for letting shared
 * AI agents use a build room's bound repo. Never synced, never invited,
 * never persisted to crew metadata: each device decides what its own
 * agents may touch.
 */

export const BUILD_ROOM_ACCESS_KEY = "crew.buildroom.access.v1";

export type BuildRoomAgentAccess = {
  /** Read-only repo tools (status/list/read) exposed to agents. */
  read: boolean;
  /** Write files + run the locally-approved build command. Implies read. */
  write: boolean;
  /**
   * SECURITY: remote room jobs are read-only even when write is on unless
   * the owner explicitly opts in here. Local owner-started jobs may write
   * whenever `write` is enabled.
   */
  allowRemoteWrite: boolean;
};

export type BuildRoomAccessMap = Record<string, BuildRoomAgentAccess>;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function buildRoomAccessKey(crewId: string, channelId: string): string {
  return `${crewId}:${channelId}`;
}

export function defaultBuildRoomAccess(): BuildRoomAgentAccess {
  return { read: false, write: false, allowRemoteWrite: false };
}

function normalizeAccess(value: unknown): BuildRoomAgentAccess {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return defaultBuildRoomAccess();
  }
  const v = value as Record<string, unknown>;
  const read = v.read === true;
  const write = v.write === true && read;
  const allowRemoteWrite = write && v.allowRemoteWrite === true;
  return { read, write, allowRemoteWrite };
}

/** Parse a persisted map fail-soft; invalid entries are dropped. */
export function parseBuildRoomAccessMap(raw: unknown): BuildRoomAccessMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: BuildRoomAccessMap = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!key || key.length > 300) continue;
    out[key] = normalizeAccess(value);
  }
  return out;
}

export function getBuildRoomAccess(
  map: BuildRoomAccessMap,
  crewId: string,
  channelId: string,
): BuildRoomAgentAccess {
  return normalizeAccess(map[buildRoomAccessKey(crewId, channelId)]);
}

/**
 * Whether an agent job may receive write/build/git tools. Remote provenance
 * (isLocalJob=false) additionally requires the explicit allowRemoteWrite
 * opt-in, so a room member cannot use a shared agent to change package.json
 * or run scripts just because local writes were enabled.
 */
export function allowsAgentWriteTools(
  access: BuildRoomAgentAccess | undefined,
  isLocalJob: boolean,
): boolean {
  const a = access ?? defaultBuildRoomAccess();
  return a.read && a.write && (isLocalJob || a.allowRemoteWrite);
}

/** Apply a permission change, forcing write -> read and dropping defaults. */
export function setBuildRoomAccess(
  map: BuildRoomAccessMap,
  crewId: string,
  channelId: string,
  next: BuildRoomAgentAccess,
): BuildRoomAccessMap {
  const key = buildRoomAccessKey(crewId, channelId);
  const normalized = normalizeAccess(next);
  const out: BuildRoomAccessMap = { ...map };
  if (!normalized.read && !normalized.write) {
    delete out[key];
  } else {
    out[key] = normalized;
  }
  return out;
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadBuildRoomAccess(storage?: StorageLike | null): BuildRoomAccessMap {
  const store = resolveStorage(storage);
  try {
    const raw = store?.getItem(BUILD_ROOM_ACCESS_KEY);
    if (!raw) return {};
    return parseBuildRoomAccessMap(JSON.parse(raw) as unknown);
  } catch {
    return {};
  }
}

export function saveBuildRoomAccess(
  map: BuildRoomAccessMap,
  storage?: StorageLike | null,
): void {
  const store = resolveStorage(storage);
  try {
    store?.setItem(BUILD_ROOM_ACCESS_KEY, JSON.stringify(map));
  } catch {
    // Persistence is best-effort; this session still honors the toggle.
  }
}
