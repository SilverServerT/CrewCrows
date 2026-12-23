import { config, slugifyRoomId, uniqueRoomId, type Channel } from "../config";
import { CHAT_HISTORY_KEY } from "./chatHistory";
import { parseRoomProject } from "./roomProject";
import { isChannelPreset } from "./roomPresets";

/**
 * A Crew is one private "server": its own VDO.Ninja room + password and
 * its own channel list. Crews live entirely in localStorage — nothing is
 * baked into the binary. A friend joins by pasting a crew invite code
 * (see encodeCrewInvite), which carries name/room/password/channels.
 */

export type Crew = {
  id: string;
  name: string;
  /** VDO.Ninja room id. */
  room: string;
  /** VDO.Ninja room password (the actual credential for a crew). */
  password: string;
  /** The crew migrated from build-time config (legacy single-server builds). */
  builtin?: boolean;
  /**
   * True when this device created/migrated the crew (its owner can cycle
   * the room/password); false for crews joined via someone else's invite.
   * Undefined on pre-ownership records: treated as owned.
   */
  owned?: boolean;
  channels: Channel[];
  /** User-created rooms inside this crew. */
  customChannels: Channel[];
  /**
   * Optional shared-project descriptor carried by invites (additive,
   * contract §2): where the crew's code lives. Display/suggestion only —
   * the local clone path is per-device (project bind), never invited.
   */
  project?: CrewProjectDescriptor;
};

/** Parse/validate an invite project descriptor; invalid fields drop out. */
export type CrewProjectDescriptor = {
  repoUrl?: string;
  defaultBranch?: string;
};

const PROJECT_REPO_URL_MAX_LENGTH = 512;
const PROJECT_BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const PROJECT_SCP_LIKE_RE = /^git@[A-Za-z0-9.-]+:[A-Za-z0-9._/-]+$/;

export function parseProjectDescriptor(
  value: unknown,
): CrewProjectDescriptor | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const p = value as Record<string, unknown>;
  let repoUrl: string | undefined;
  if (typeof p.repoUrl === "string") {
    const raw = p.repoUrl.trim();
    if (raw && raw.length <= PROJECT_REPO_URL_MAX_LENGTH && !/\s/.test(raw)) {
      if (PROJECT_SCP_LIKE_RE.test(raw)) {
        repoUrl = raw;
      } else {
        try {
          const parsed = new URL(raw);
          if (
            (parsed.protocol === "https:" || parsed.protocol === "http:") &&
            parsed.hostname &&
            !parsed.username &&
            !parsed.password
          ) {
            repoUrl = parsed.href.replace(/\/+$/, "");
          }
        } catch {
          // Invalid URL: drop the field, keep the invite valid.
        }
      }
    }
  }
  let defaultBranch: string | undefined;
  if (typeof p.defaultBranch === "string") {
    const raw = p.defaultBranch.trim();
    if (
      raw.length > 0 &&
      raw.length <= 128 &&
      PROJECT_BRANCH_RE.test(raw) &&
      !raw.includes("..") &&
      !raw.endsWith("/") &&
      !raw.endsWith(".")
    ) {
      defaultBranch = raw;
    }
  }
  if (!repoUrl && !defaultBranch) return undefined;
  return {
    ...(repoUrl ? { repoUrl } : {}),
    ...(defaultBranch ? { defaultBranch } : {}),
  };
}

export type CrewStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
};

export const CREWS_KEY = "crew.crews.v1";
export const ACTIVE_CREW_KEY = "crew.activeCrew.v1";
export const LAST_CHANNEL_KEY = "crew.lastChannel.v1";
export const BUILTIN_CREW_ID = "builtin";
const LEGACY_CUSTOM_CHANNELS_KEY = "crew.customChannels.v1";
export const CREW_INVITE_PREFIX = "crew1.";

function defaultStorage(): CrewStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function defaultBuildRoomChannel(
  existingIds: Iterable<string> = [],
): Channel {
  return {
    id: uniqueRoomId("Build Room", existingIds),
    name: "Build Room",
    mode: "code",
    preset: "build-room",
  };
}

export function defaultImageGenChannel(
  existingIds: Iterable<string> = [],
): Channel {
  return {
    id: uniqueRoomId("ImageGen", existingIds),
    name: "ImageGen",
    mode: "video",
    preset: "image-gen",
  };
}

export function defaultChannels(): Channel[] {
  return [
    { id: "general", name: "General", mode: "video" },
    { id: "hangout", name: "Hangout", mode: "video" },
    { id: "afk", name: "AFK", mode: "idle" },
    defaultBuildRoomChannel(),
    defaultImageGenChannel(),
  ];
}

/**
 * Ensure a crew's built-in channel list includes the default Build Room when
 * it has no code-mode room. Any existing code room (built-in or custom) or
 * any room carrying the `build-room` preset suppresses the default; rooms
 * named/renamed by the user are preserved as-is. If an unrelated room already
 * owns the `build-room` id, the default gets the next unique id
 * (`build-room-2`, …). Returns the original array when nothing changes and
 * never modifies `customChannels`.
 */
export function ensureDefaultBuildRoom(
  channels: Channel[],
  customChannels: Channel[] = [],
): Channel[] {
  const all = [...channels, ...customChannels];
  if (all.some((channel) => channel.mode === "code" || channel.preset === "build-room")) {
    return channels;
  }
  return [
    ...channels,
    defaultBuildRoomChannel(all.map((channel) => channel.id)),
  ];
}

function normalizeRoomName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function isImageGenLikeChannel(channel: Channel): boolean {
  const name = normalizeRoomName(channel.name);
  return (
    channel.preset === "image-gen" ||
    name === "imagegen" ||
    name === "image gen"
  );
}

/**
 * Ensure the built-in channel list has the default ImageGen room when no
 * ImageGen-like room exists. Rooms carrying the `image-gen` preset or named
 * ImageGen / Image Gen (case-insensitive, trimmed) anywhere in channels or
 * customChannels suppress the default. An unrelated room squatting on the
 * `image-gen` id is preserved and the default gets a unique id
 * (`image-gen-2`, …). Never modifies customChannels; returns the original
 * array when nothing changes.
 */
export function ensureDefaultImageGenRoom(
  channels: Channel[],
  customChannels: Channel[] = [],
): Channel[] {
  const all = [...channels, ...customChannels];
  if (all.some(isImageGenLikeChannel)) return channels;
  return [
    ...channels,
    defaultImageGenChannel(all.map((channel) => channel.id)),
  ];
}

/**
 * ImageGen is a normal audio/video-capable room, not an AFK/idle room.
 * Upgrade preset-bearing ImageGen rooms that were created with the old
 * `idle` default to `video`; custom non-preset idle rooms are untouched.
 */
export function upgradeImageGenChannelModes(channels: Channel[]): Channel[] {
  let changed = false;
  const upgraded = channels.map((channel): Channel => {
    if (channel.preset === "image-gen" && channel.mode === "idle") {
      changed = true;
      return { ...channel, mode: "video" };
    }
    return channel;
  });
  return changed ? upgraded : channels;
}

/** Apply all default-room migrations (ImageGen mode, Build Room, ImageGen). */
export function ensureDefaultChannels(
  channels: Channel[],
  customChannels: Channel[] = [],
): Channel[] {
  const upgradedChannels = upgradeImageGenChannelModes(channels);
  const withBuildRoom = ensureDefaultBuildRoom(
    upgradedChannels,
    customChannels,
  );
  return ensureDefaultImageGenRoom(withBuildRoom, customChannels);
}

/**
 * Exact shape of the old built-in default Voice room (from the legacy
 * `defaultChannels()`). Only this exact built-in shape is migrated away;
 * custom/renamed/preset-bearing voice rooms are left alone.
 */
export function isLegacyDefaultVoiceChannel(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const channel = value as Record<string, unknown>;
  return (
    channel.id === "voice" &&
    channel.name === "Voice" &&
    channel.mode === "voice" &&
    channel.preset === undefined &&
    channel.project === undefined
  );
}

/** Drop the legacy default Voice room from a built-in channel list. */
export function stripLegacyDefaultVoiceChannels(channels: Channel[]): Channel[] {
  return channels.filter((channel) => !isLegacyDefaultVoiceChannel(channel));
}

function migrateDefaultChannels(
  channels: Channel[],
  customChannels: Channel[] = [],
): Channel[] {
  const migrated = stripLegacyDefaultVoiceChannels(channels);
  const base = migrated.length > 0 ? migrated : defaultChannels();
  return ensureDefaultChannels(base, customChannels);
}

function isValidChannel(value: unknown): value is Channel {
  if (!value || typeof value !== "object") return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c.id === "string" &&
    c.id.length > 0 &&
    typeof c.name === "string" &&
    (c.mode === "video" ||
      c.mode === "voice" ||
      c.mode === "idle" ||
      c.mode === "code")
  );
}

function validChannels(value: unknown): Channel[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const out: Channel[] = [];
  for (const entry of value) {
    if (!isValidChannel(entry) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const raw = entry as unknown as Record<string, unknown>;
    const project = parseRoomProject(raw.project);
    const preset = isChannelPreset(raw.preset) ? raw.preset : undefined;
    out.push({
      id: entry.id,
      name: entry.name,
      mode: entry.mode,
      ...(preset ? { preset } : {}),
      ...(project ? { project } : {}),
    });
  }
  return out.length > 0 ? out : null;
}

function parseCrew(value: unknown): Crew | null {
  if (!value || typeof value !== "object") return null;
  const c = value as Record<string, unknown>;
  if (
    typeof c.id !== "string" ||
    !c.id ||
    typeof c.name !== "string" ||
    !c.name ||
    typeof c.room !== "string" ||
    !c.room ||
    typeof c.password !== "string" ||
    !c.password
  ) {
    return null;
  }
  const customChannels = upgradeImageGenChannelModes(
    validChannels(c.customChannels) ?? [],
  );
  return {
    id: c.id,
    name: c.name,
    room: c.room,
    password: c.password,
    builtin: c.builtin === true || undefined,
    owned: c.owned !== false,
    channels: migrateDefaultChannels(
      validChannels(c.channels) ?? defaultChannels(),
      customChannels,
    ),
    customChannels,
    project: parseProjectDescriptor(c.project),
  };
}

function loadLegacyCustomChannels(storage: CrewStorage): Channel[] {
  try {
    const raw = storage.getItem(LEGACY_CUSTOM_CHANNELS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    const valid = validChannels(parsed) ?? [];
    // Drop anything that now collides with a built-in channel id.
    return valid.filter((c) => !config.channels.some((cfg) => cfg.id === c.id));
  } catch {
    return [];
  }
}

/** Prefix pre-crews chat history keys with the builtin crew id, once. */
function migrateLegacyChatHistory(storage: CrewStorage): void {
  try {
    const raw = storage.getItem(CHAT_HISTORY_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return;
    const next: Record<string, unknown> = {};
    let changed = false;
    for (const [key, entries] of Object.entries(parsed)) {
      if (key.includes(":")) {
        next[key] = entries;
      } else {
        next[`${BUILTIN_CREW_ID}:${key}`] = entries;
        changed = true;
      }
    }
    if (changed) storage.setItem(CHAT_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // History migration is best-effort.
  }
}

function builtinCrewFromConfig(storage: CrewStorage): Crew | null {
  if (!config.vdoRoom || !config.vdoPassword) return null;
  migrateLegacyChatHistory(storage);
  const customChannels = upgradeImageGenChannelModes(
    loadLegacyCustomChannels(storage),
  );
  return {
    id: BUILTIN_CREW_ID,
    name: config.serverName || "Crew",
    room: config.vdoRoom,
    password: config.vdoPassword,
    builtin: true,
    owned: true,
    channels: migrateDefaultChannels(config.channels, customChannels),
    customChannels,
  };
}

/**
 * Load this device's crews. First run migrates the legacy single-server
 * setup (build-config room/password/channels/custom rooms/chat history)
 * into a "builtin" crew so existing users land exactly where they were.
 * Generic binaries (no baked room) start with an empty list.
 */
export function loadCrews(storage: CrewStorage | null = defaultStorage()): Crew[] {
  if (!storage) {
    const builtin = builtinCrewFromConfig({
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    });
    return builtin ? [builtin] : [];
  }
  try {
    const raw = storage.getItem(CREWS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        // Remember which stored crews had the legacy default Voice room so
        // their remembered last channel can follow the migration.
        const legacyVoiceCrewIds = new Set<string>();
        for (const entry of parsed) {
          if (!entry || typeof entry !== "object") continue;
          const record = entry as Record<string, unknown>;
          if (
            typeof record.id === "string" &&
            Array.isArray(record.channels) &&
            record.channels.some(isLegacyDefaultVoiceChannel)
          ) {
            legacyVoiceCrewIds.add(record.id);
          }
        }
        const crews = parsed
          .map(parseCrew)
          .filter((c): c is Crew => c !== null);
        // Dedupe ids defensively.
        const deduped = crews.filter(
          (c, i) => crews.findIndex((o) => o.id === c.id) === i,
        );
        // Persist the migration (and any normalization) best-effort.
        try {
          if (JSON.stringify(parsed) !== JSON.stringify(deduped)) {
            saveCrews(deduped, storage);
          }
        } catch {
          // Persistence is best-effort.
        }
        // Move a remembered legacy "voice" channel to "hangout" only for
        // crews whose legacy default Voice room was actually removed.
        if (legacyVoiceCrewIds.size > 0) {
          try {
            const map = loadLastChannelMap(storage);
            let mapChanged = false;
            for (const crew of deduped) {
              if (!legacyVoiceCrewIds.has(crew.id)) continue;
              if (map[crew.id] !== "voice") continue;
              const hasHangout = crew.channels.some((c) => c.id === "hangout");
              const hasCurrentVoice =
                crew.channels.some((c) => c.id === "voice") ||
                crew.customChannels.some((c) => c.id === "voice");
              if (hasHangout && !hasCurrentVoice) {
                map[crew.id] = "hangout";
                mapChanged = true;
              }
            }
            if (mapChanged) saveLastChannelMap(map, storage);
          } catch {
            // Last-channel migration is best-effort.
          }
        }
        return deduped;
      }
      return [];
    }
  } catch {
    return [];
  }
  const builtin = builtinCrewFromConfig(storage);
  if (!builtin) return [];
  const crews = [builtin];
  saveCrews(crews, storage);
  return crews;
}

export function saveCrews(
  crews: Crew[],
  storage: CrewStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(CREWS_KEY, JSON.stringify(crews));
  } catch {
    // Persistence is best-effort.
  }
}

export function loadActiveCrewId(
  storage: CrewStorage | null = defaultStorage(),
): string | null {
  try {
    return storage?.getItem(ACTIVE_CREW_KEY) ?? null;
  } catch {
    return null;
  }
}

export function saveActiveCrewId(
  id: string,
  storage: CrewStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(ACTIVE_CREW_KEY, id);
  } catch {
    // Persistence is best-effort.
  }
}

function loadLastChannelMap(
  storage: CrewStorage | null,
): Record<string, string> {
  try {
    const raw = storage?.getItem(LAST_CHANNEL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [crewId, channelId] of Object.entries(parsed)) {
      if (
        typeof crewId === "string" &&
        crewId &&
        typeof channelId === "string" &&
        channelId
      ) {
        out[crewId] = channelId;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveLastChannelMap(
  map: Record<string, string>,
  storage: CrewStorage | null,
): void {
  if (!storage) return;
  try {
    storage.setItem(LAST_CHANNEL_KEY, JSON.stringify(map));
  } catch {
    // Persistence is best-effort.
  }
}

/** Channel most recently joined in this crew, or null. */
export function loadLastChannelId(
  crewId: string,
  storage: CrewStorage | null = defaultStorage(),
): string | null {
  if (!crewId) return null;
  return loadLastChannelMap(storage)[crewId] ?? null;
}

/** Remember the last channel joined in this crew (for auto-rejoin). */
export function saveLastChannelId(
  crewId: string,
  channelId: string,
  storage: CrewStorage | null = defaultStorage(),
): void {
  if (!crewId || !channelId) return;
  const map = loadLastChannelMap(storage);
  map[crewId] = channelId;
  saveLastChannelMap(map, storage);
}

/** Forget the remembered channel for this crew (explicit Leave). */
export function clearLastChannelId(
  crewId: string,
  storage: CrewStorage | null = defaultStorage(),
): void {
  if (!crewId) return;
  const map = loadLastChannelMap(storage);
  if (!(crewId in map)) return;
  delete map[crewId];
  saveLastChannelMap(map, storage);
}

export function resolveActiveCrew(
  crews: Crew[],
  storage: CrewStorage | null = defaultStorage(),
): Crew | null {
  if (crews.length === 0) return null;
  const storedId = loadActiveCrewId(storage);
  return (
    crews.find((c) => c.id === storedId) ??
    crews.find((c) => c.id === BUILTIN_CREW_ID) ??
    crews[0] ??
    null
  );
}

const RANDOM_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

function randomToken(length: number): string {
  const bytes = new Uint8Array(length);
  const source =
    typeof crypto !== "undefined" && "getRandomValues" in crypto
      ? crypto
      : null;
  if (source) {
    source.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return [...bytes].map((b) => RANDOM_ALPHABET[b % RANDOM_ALPHABET.length]).join("");
}

function uniqueCrewId(existingIds: Iterable<string>): string {
  const taken = new Set(existingIds);
  for (;;) {
    const candidate = `crew-${randomToken(8)}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * Create a brand-new crew: fresh unguessable VDO room + password, default
 * channels. The creator shares `encodeCrewInvite(crew)` so friends can
 * join without anything baked into the binary.
 */
export function createCrew(
  name: string,
  existingIds: Iterable<string> = [],
): Crew {
  const trimmed = name.trim().slice(0, 40) || "My Crew";
  const slug = slugifyRoomId(trimmed).slice(0, 20);
  return {
    id: uniqueCrewId(existingIds),
    name: trimmed,
    room: `crew-${slug}-${randomToken(6)}`,
    password: randomToken(24),
    owned: true,
    channels: defaultChannels(),
    customChannels: [],
  };
}

/** Same room+password already joined? Returns the existing crew. */
export function findCrewByRoomPassword(
  crews: Crew[],
  room: string,
  password: string,
): Crew | null {
  return crews.find((c) => c.room === room && c.password === password) ?? null;
}

export function removeCrew(crews: Crew[], id: string): Crew[] {
  return crews.filter((c) => c.id !== id);
}

/** Only the crew's owner (this device created/migrated it) may cycle its credentials. */
export function canRotateCrewCredentials(crew: Crew): boolean {
  return crew.builtin === true || crew.owned !== false;
}

/**
 * Cycle a crew's room id + password (use when either may be compromised).
 * Identity, name, channels, custom rooms, and ownership are preserved;
 * every old invite code/link stops working immediately, so the crew
 * needs fresh invites after rotation.
 */
export function rotateCrewCredentials(crew: Crew): Crew {
  const slug = slugifyRoomId(crew.name).slice(0, 20);
  let room = `crew-${slug}-${randomToken(6)}`;
  while (room === crew.room) {
    room = `crew-${slug}-${randomToken(6)}`;
  }
  let password = randomToken(24);
  while (password === crew.password) {
    password = randomToken(24);
  }
  return { ...crew, owned: true, room, password };
}

// ---------------------------------------------------------------------------
// Crew invite codes: `crew1.<base64url(JSON)>` carrying name/room/password
// (and channels when non-default). Treat like a password — DM only.
// ---------------------------------------------------------------------------

export type CrewInvitePayload = {
  v: 1;
  name: string;
  room: string;
  password: string;
  channels?: Channel[];
  /** Additive optional shared-project descriptor (contract §2). */
  project?: CrewProjectDescriptor;
};

function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function base64UrlDecode(encoded: string): string {
  const base64 = encoded.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeCrewInvite(crew: Crew): string {
  const project = parseProjectDescriptor(crew.project);
  const payload: CrewInvitePayload = {
    v: 1,
    name: crew.name,
    room: crew.room,
    password: crew.password,
    channels: [...crew.channels, ...crew.customChannels],
    ...(project ? { project } : {}),
  };
  return CREW_INVITE_PREFIX + base64UrlEncode(JSON.stringify(payload));
}

function payloadFromObject(value: unknown): CrewInvitePayload | null {
  if (!value || typeof value !== "object") return null;
  const p = value as Record<string, unknown>;
  const room = typeof p.room === "string" ? p.room.trim() : "";
  const password = typeof p.password === "string" ? p.password.trim() : "";
  if (!room || !password || room.length > 200 || password.length > 200) {
    return null;
  }
  const name =
    typeof p.name === "string" && p.name.trim()
      ? p.name.trim().slice(0, 40)
      : "Joined Crew";
  const project = parseProjectDescriptor(p.project);
  const validatedChannels = validChannels(p.channels);
  const strippedChannels = validatedChannels
    ? stripLegacyDefaultVoiceChannels(validatedChannels)
    : null;
  const migratedChannels =
    strippedChannels && strippedChannels.length > 0
      ? ensureDefaultChannels(strippedChannels)
      : null;
  return {
    v: 1,
    name,
    room,
    password,
    channels:
      migratedChannels && migratedChannels.length > 0
        ? migratedChannels
        : undefined,
    ...(project ? { project } : {}),
  };
}

function payloadFromVdoUrl(input: string): CrewInvitePayload | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  // Any pasted vdo.ninja (or app) URL carrying room+password works.
  const room = url.searchParams.get("room")?.trim() ?? "";
  const password = url.searchParams.get("password")?.trim() ?? "";
  if (!room || !password) return null;
  return payloadFromObject({ name: "Joined Crew", room, password });
}

/**
 * Decode whatever the joiner pasted: a `crew1.` invite code, an app
 * `#/join/<code>` link, raw invite JSON, or a direct vdo.ninja link
 * (room+password query params).
 */
export function decodeCrewInvite(input: string): CrewInvitePayload | null {
  const trimmed = input.trim().replace(/^["']+|["']+$/g, "");
  if (!trimmed) return null;

  const chunks = trimmed
    .split(/\s+/)
    .flatMap((chunk) => [chunk, chunk.replace(/^[("'<[]+|[)"'>\].,]+$/g, "")])
    .filter(Boolean);

  for (const chunk of chunks) {
    const joinMatch = chunk.match(/#\/?join\/([^/?#\s]+)/i)?.[1];
    const codeCandidate = joinMatch ?? chunk;
    if (codeCandidate.startsWith(CREW_INVITE_PREFIX)) {
      try {
        const parsed = JSON.parse(
          base64UrlDecode(codeCandidate.slice(CREW_INVITE_PREFIX.length)),
        ) as unknown;
        const payload = payloadFromObject(parsed);
        if (payload) return payload;
      } catch {
        // Fall through to other formats.
      }
    }
    if (chunk.startsWith("{")) {
      try {
        const payload = payloadFromObject(JSON.parse(chunk) as unknown);
        if (payload) return payload;
      } catch {
        // Not JSON after all.
      }
    }
    const fromUrl = payloadFromVdoUrl(chunk);
    if (fromUrl) return fromUrl;
  }
  return null;
}

/** Build a local Crew from a decoded invite (fresh local id, deduped by caller). */
export function crewFromInvite(
  payload: CrewInvitePayload,
  existingIds: Iterable<string> = [],
): Crew {
  const inviteChannels = payload.channels
    ? stripLegacyDefaultVoiceChannels(payload.channels)
    : defaultChannels();
  const baseChannels =
    inviteChannels.length > 0 ? inviteChannels : defaultChannels();
  return {
    id: uniqueCrewId(existingIds),
    name: payload.name,
    room: payload.room,
    password: payload.password,
    owned: false,
    channels: ensureDefaultChannels(baseChannels),
    customChannels: [],
    project: payload.project,
  };
}

/** Max accepted length for a `crew://join/<code>` deep link. */
export const CREW_DEEP_LINK_MAX_LENGTH = 4096;

/**
 * Strictly parse an OS deep link of the exact form
 * `crew://join/<crew1-code>`. Returns the invite code, or null for
 * anything else (callers must ignore null silently and never log
 * the code). Mirrored by the tiny parser in electron/main.cjs —
 * keep the two in sync.
 */
export function parseCrewDeepLink(input: string): string | null {
  if (
    typeof input !== "string" ||
    input.length === 0 ||
    input.length > CREW_DEEP_LINK_MAX_LENGTH ||
    input !== input.trim() ||
    !input.startsWith("crew://")
  ) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "crew:" || url.hostname !== "join") return null;
  if (url.search || url.hash) return null;
  const match = url.pathname.match(/^\/([^/]+)$/)?.[1];
  if (!match || !/^crew1\.[A-Za-z0-9_-]+$/.test(match)) return null;
  return match;
}

/** Extract a crew invite code from `#/join/<code>` in the current URL. */
export function crewJoinCodeFromLocation(
  location: Location = window.location,
): string | null {
  const match = location.hash.match(/#\/?join\/([^/?#]+)/i)?.[1];
  if (!match) return null;
  try {
    return decodeURIComponent(match);
  } catch {
    return match;
  }
}

/**
 * Append a crew, deduping on room+password. On a match the existing
 * crew stays exactly as-is (name/owned/builtin, channel order, custom
 * rooms) except that invite channels whose ids are not present
 * locally are appended — so re-joining with a newer invite can gain
 * channels (e.g. a voice room added later) without losing local ones.
 * Returns the crew to enter.
 */
export function upsertCrew(crews: Crew[], crew: Crew): { crews: Crew[]; crew: Crew } {
  const existing = findCrewByRoomPassword(crews, crew.room, crew.password);
  if (!existing) {
    const customChannels = upgradeImageGenChannelModes(crew.customChannels);
    const channels = ensureDefaultChannels(crew.channels, customChannels);
    if (
      channels === crew.channels &&
      customChannels === crew.customChannels
    ) {
      return { crews: [...crews, crew], crew };
    }
    const normalized: Crew = { ...crew, channels, customChannels };
    return { crews: [...crews, normalized], crew: normalized };
  }
  const existingCustomChannels = upgradeImageGenChannelModes(
    existing.customChannels,
  );
  const knownIds = new Set([
    ...existing.channels.map((c) => c.id),
    ...existingCustomChannels.map((c) => c.id),
  ]);
  const additions = crew.channels.filter(
    (c) => !knownIds.has(c.id) && !isLegacyDefaultVoiceChannel(c),
  );
  // Project descriptor adoption follows the same append-only rule: a
  // local descriptor always wins; an invite fills in only when absent.
  const adoptProject =
    !existing.project && crew.project ? crew.project : undefined;
  // Migrate an existing crew missing default rooms (Build Room, ImageGen)
  // and upgrade old preset ImageGen idle rooms; incoming code/ImageGen rooms
  // or local custom rooms suppress defaults.
  const mergedChannels = ensureDefaultChannels(
    additions.length > 0
      ? [...existing.channels, ...additions]
      : existing.channels,
    existingCustomChannels,
  );
  const customChannelsChanged =
    existingCustomChannels !== existing.customChannels;
  if (
    mergedChannels === existing.channels &&
    !customChannelsChanged &&
    !adoptProject
  ) {
    return { crews, crew: existing };
  }
  const merged: Crew = {
    ...existing,
    channels: mergedChannels,
    ...(customChannelsChanged
      ? { customChannels: existingCustomChannels }
      : {}),
    ...(adoptProject ? { project: adoptProject } : {}),
  };
  return {
    crews: crews.map((c) => (c.id === existing.id ? merged : c)),
    crew: merged,
  };
}
