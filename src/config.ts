export type ChannelMode = "video" | "voice" | "idle";

/** One-click room presets that can be persisted on a channel. */
export type ChannelPreset =
  | "game-night"
  | "watch-party"
  | "image-gen";

export type Channel = {
  id: string;
  name: string;
  mode: ChannelMode;
  /** Optional one-click preset the room was created from (additive). */
  preset?: ChannelPreset;
};

/**
 * A room type from storage, an invite, a friend or the build settings; null
 * when unknown. "code" is the build room of version 1.28 and older. It becomes
 * a voice room: the same media limits, and mic and camera off until a click.
 */
export function parseChannelMode(value: unknown): ChannelMode | null {
  if (value === "code") return "voice";
  return value === "video" || value === "voice" || value === "idle"
    ? value
    : null;
}

export function parseChannels(raw: string | undefined): Channel[] {
  const fallback: Channel[] = [
    { id: "general", name: "General", mode: "video" },
    { id: "hangout", name: "Hangout", mode: "video" },
    { id: "afk", name: "AFK", mode: "idle" },
    {
      id: "image-gen",
      name: "ImageGen",
      mode: "video",
      preset: "image-gen",
    },
  ];

  if (!raw?.trim()) return fallback;

  const seen = new Set<string>();
  const parsed = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [id, name, mode] = part.split(":").map((s) => s.trim());
      if (!id || seen.has(id)) return null;
      seen.add(id);
      return {
        id,
        name: name || id,
        mode: parseChannelMode(mode) ?? "video",
      } satisfies Channel;
    })
    .filter((c): c is Channel => c !== null);

  return parsed.length > 0 ? parsed : fallback;
}

/** Deterministic slug for a user-created room name (same name -> same id everywhere). */
export function slugifyRoomId(name: string): string {
  const slug = name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
  return slug || "room";
}

/**
 * Room ids are looked up in plain objects all over the app. An id such as
 * "constructor" finds a built-in there and stops the app from drawing.
 */
export function isUsableRoomId(id: string): boolean {
  return id.length > 0 && !(id in Object.prototype);
}

export function uniqueRoomId(name: string, existingIds: Iterable<string>): string {
  const base = slugifyRoomId(name);
  const taken = new Set(existingIds);
  if (!taken.has(base) && isUsableRoomId(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function parseHashes(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => /^[a-f0-9]{64}$/.test(h));
}

export const config = {
  serverName: import.meta.env.VITE_SERVER_NAME?.trim() || "Crew",
  vdoRoom: import.meta.env.VITE_VDO_ROOM?.trim() || "",
  vdoPassword: import.meta.env.VITE_VDO_PASSWORD?.trim() || "",
  inviteHashes: parseHashes(import.meta.env.VITE_INVITE_HASHES),
  guestPasswordHash:
    /^[a-f0-9]{64}$/.test(
      (import.meta.env.VITE_GUEST_PASSWORD_HASH || "").trim().toLowerCase(),
    )
      ? (import.meta.env.VITE_GUEST_PASSWORD_HASH || "").trim().toLowerCase()
      : "",
  channels: parseChannels(import.meta.env.VITE_CHANNELS),
  sessionDays: Number(import.meta.env.VITE_SESSION_DAYS) || 14,
  appOrigin: import.meta.env.VITE_APP_ORIGIN?.trim() || "",
  vdoOrigin: "https://vdo.ninja",
};

export function configReady(): { ok: true } | { ok: false; reason: string } {
  if (!config.vdoRoom || !config.vdoPassword) {
    return {
      ok: false,
      reason:
        "Missing VITE_VDO_ROOM or VITE_VDO_PASSWORD. Copy .env.example to .env.local and fill them in.",
    };
  }
  if (config.inviteHashes.length === 0) {
    return {
      ok: false,
      reason:
        "No invite hashes configured. Run npm run invite and add the hash to VITE_INVITE_HASHES.",
    };
  }
  return { ok: true };
}
