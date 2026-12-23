/**
 * Per-person playback volume preferences, saved on this device by display
 * name so they survive a peer reconnecting with a new VDO stream ID.
 * Applied with VDO.Ninja's `{volume, target: streamID}` iframe command.
 */

export const PEER_VOLUMES_STORAGE_KEY = "crew.peerVolumes.v1";
export const MAX_PEER_VOLUME_ENTRIES = 500;
const NAME_MAX = 80;

export type PeerVolumePref = {
  /** Saved volume 0..1 (used when not muted). */
  volume: number;
  /** Mute only for this device; slider value is preserved. */
  muted: boolean;
};

export type PeerVolumesMap = Record<string, PeerVolumePref>;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function peerVolumeKey(name: unknown): string {
  if (typeof name !== "string") return "";
  return name.trim().replace(/\s+/g, " ").toLowerCase().slice(0, NAME_MAX);
}

export function defaultPeerVolumePref(): PeerVolumePref {
  return { volume: 1, muted: false };
}

export function isDefaultPeerVolumePref(pref: PeerVolumePref): boolean {
  return !pref.muted && pref.volume >= 1;
}

export function effectivePeerVolume(pref: PeerVolumePref): number {
  return pref.muted ? 0 : Math.max(0, Math.min(1, pref.volume));
}

export function sanitizePeerVolumesMap(value: unknown): PeerVolumesMap {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: PeerVolumesMap = {};
  let count = 0;
  for (const [rawKey, rawPref] of Object.entries(value)) {
    if (count >= MAX_PEER_VOLUME_ENTRIES) break;
    if (
      !rawKey ||
      rawKey.length > NAME_MAX * 2 ||
      rawKey === "__proto__" ||
      rawKey === "constructor" ||
      rawKey === "prototype"
    ) {
      continue;
    }
    if (!rawPref || typeof rawPref !== "object" || Array.isArray(rawPref)) {
      continue;
    }
    const p = rawPref as Record<string, unknown>;
    const rawVol = typeof p.volume === "number" && Number.isFinite(p.volume)
      ? p.volume
      : 1;
    const pref: PeerVolumePref = {
      volume: Math.max(0, Math.min(1, rawVol)),
      muted: p.muted === true,
    };
    if (isDefaultPeerVolumePref(pref)) continue;
    const key = peerVolumeKey(rawKey);
    if (!key) continue;
    out[key] = pref;
    count += 1;
  }
  return out;
}

export function loadPeerVolumes(
  storage: StorageLike | null = (() => {
    try {
      return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
      return null;
    }
  })(),
): PeerVolumesMap {
  if (!storage) return {};
  try {
    const raw = storage.getItem(PEER_VOLUMES_STORAGE_KEY);
    if (!raw) return {};
    return sanitizePeerVolumesMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function savePeerVolumes(
  map: unknown,
  storage: StorageLike | null = (() => {
    try {
      return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
      return null;
    }
  })(),
): PeerVolumesMap {
  const clean = sanitizePeerVolumesMap(map);
  if (storage) {
    try {
      storage.setItem(PEER_VOLUMES_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // Best effort.
    }
  }
  return clean;
}

export function peerVolumePrefFor(
  map: PeerVolumesMap,
  name: unknown,
): PeerVolumePref {
  const key = peerVolumeKey(name);
  const pref = key ? map[key] : undefined;
  return pref
    ? { volume: pref.volume, muted: pref.muted }
    : defaultPeerVolumePref();
}

export function setPeerVolumePref(
  map: PeerVolumesMap,
  name: unknown,
  patch: Partial<PeerVolumePref>,
): PeerVolumesMap {
  const key = peerVolumeKey(name);
  if (!key) return map;
  const current = map[key] ?? defaultPeerVolumePref();
  const next: PeerVolumePref = {
    volume:
      typeof patch.volume === "number" && Number.isFinite(patch.volume)
        ? Math.max(0, Math.min(1, patch.volume))
        : current.volume,
    muted: typeof patch.muted === "boolean" ? patch.muted : current.muted,
  };
  const out: PeerVolumesMap = { ...map };
  if (isDefaultPeerVolumePref(next)) {
    delete out[key];
  } else {
    out[key] = next;
  }
  return out;
}

/** VDO.Ninja iframe command for one peer's playback volume (0..1). */
export function buildPeerVolumeCommand(
  streamID: string,
  pref: PeerVolumePref,
): { volume: number; target: string } {
  return {
    volume: Math.max(0, Math.min(1, effectivePeerVolume(pref))),
    target: streamID,
  };
}
