/**
 * Per-room Cloudflare Worker whisper settings for Crew.
 *
 * Stores one optional WebSocket endpoint + token per crew room in
 * <userDataDir>/whisper-cloud.json (mode 0600). No server and no network
 * here; the renderer owns the WebSocket connection. Tokens are never logged
 * and are only returned for the room they belong to.
 */

const fs = require("node:fs");
const path = require("node:path");

const CONFIG_FILE = "whisper-cloud.json";
const MAX_ROOM_LENGTH = 128;
const MAX_URL_LENGTH = 512;
const MAX_TOKEN_LENGTH = 512;

/** Addresses of this computer itself. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

const EMPTY_CONFIG = Object.freeze({ enabled: false, url: "", token: "" });

/**
 * Normalize a cloud whisper base URL (http/https/ws/wss, no embedded
 * credentials). Trailing slashes and a trailing `/crew` suffix are removed.
 * Returns "" when the URL is invalid, or unencrypted to another computer.
 */
function normalizeCloudWhisperUrl(input) {
  if (typeof input !== "string") return "";
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return "";
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "";
  }
  let protocol;
  if (parsed.protocol === "http:" || parsed.protocol === "ws:") {
    // Unencrypted, everyone on the way could read the token.
    if (!LOCAL_HOSTS.includes(parsed.hostname)) return "";
    protocol = "ws:";
  } else if (parsed.protocol === "https:" || parsed.protocol === "wss:") {
    protocol = "wss:";
  } else {
    return "";
  }
  if (!parsed.hostname) return "";
  if (parsed.username || parsed.password) return "";
  let pathname = parsed.pathname || "";
  pathname = pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/crew")) {
    pathname = pathname.slice(0, -5).replace(/\/+$/, "");
  }
  return `${protocol}//${parsed.host}${pathname}`;
}

function validRoom(room) {
  if (typeof room !== "string") return null;
  const trimmed = room.trim();
  if (!trimmed || trimmed.length > MAX_ROOM_LENGTH) return null;
  if (
    trimmed === "__proto__" ||
    trimmed === "constructor" ||
    trimmed === "prototype"
  ) {
    return null;
  }
  return trimmed;
}

function createCloudWhisperConfig(options = {}) {
  const userDataDir = String(options.userDataDir || "");
  if (!userDataDir) throw new Error("userDataDir is required");
  const configPath = path.join(userDataDir, CONFIG_FILE);

  function loadRooms() {
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
    } catch {
      raw = null;
    }
    const rooms = new Map();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return rooms;
    const source =
      raw.rooms && typeof raw.rooms === "object" && !Array.isArray(raw.rooms)
        ? raw.rooms
        : null;
    if (!source) return rooms;
    for (const [key, value] of Object.entries(source)) {
      const room = validRoom(key);
      if (!room || !value || typeof value !== "object" || Array.isArray(value)) {
        continue;
      }
      const enabled = value.enabled === true;
      const url =
        typeof value.url === "string"
          ? normalizeCloudWhisperUrl(value.url)
          : "";
      const token =
        typeof value.token === "string"
          ? value.token.trim().slice(0, MAX_TOKEN_LENGTH)
          : "";
      const keyRoom = validRoom(value.keyRoom);
      rooms.set(room, { enabled, url, token, ...(keyRoom ? { keyRoom } : {}) });
    }
    return rooms;
  }

  function saveRooms(rooms) {
    const payload = { rooms: Object.create(null) };
    for (const [room, cfg] of rooms) {
      payload.rooms[room] = {
        enabled: cfg.enabled === true,
        url: cfg.url,
        token: cfg.token,
        ...(cfg.keyRoom ? { keyRoom: cfg.keyRoom } : {}),
      };
    }
    fs.mkdirSync(userDataDir, { recursive: true });
    const tmp = `${configPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 });
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      // Best-effort permissions on filesystems without chmod.
    }
    fs.renameSync(tmp, configPath);
    try {
      fs.chmodSync(configPath, 0o600);
    } catch {
      // Best-effort permissions on filesystems without chmod.
    }
  }

  function getConfig(room) {
    const key = validRoom(room);
    if (!key) return { ok: false, error: "Invalid room." };
    const rooms = loadRooms();
    const cfg = rooms.get(key) || EMPTY_CONFIG;
    return {
      ok: true,
      room: key,
      enabled: cfg.enabled === true,
      url: cfg.url,
      token: cfg.token,
      ...(cfg.keyRoom ? { keyRoom: cfg.keyRoom } : {}),
    };
  }

  function setConfig(room, input) {
    const key = validRoom(room);
    if (!key) return { ok: false, error: "Invalid room." };
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return { ok: false, error: "Invalid config." };
    }
    const enabled = input.enabled;
    if (typeof enabled !== "boolean") {
      return { ok: false, error: "Enabled must be boolean." };
    }

    let url = "";
    if (input.url !== undefined && typeof input.url !== "string") {
      return { ok: false, error: "URL must be a string." };
    }
    const rawUrl = typeof input.url === "string" ? input.url.trim() : "";
    if (rawUrl) {
      if (rawUrl.length > MAX_URL_LENGTH) {
        return { ok: false, error: "URL is too long." };
      }
      url = normalizeCloudWhisperUrl(rawUrl);
      if (!url) {
        return { ok: false, error: "Enter an address that starts with https:// or wss://." };
      }
    } else if (enabled) {
      return { ok: false, error: "URL is required when enabled." };
    }

    if (input.token !== undefined && typeof input.token !== "string") {
      return { ok: false, error: "Token must be a string." };
    }
    const token = typeof input.token === "string" ? input.token.trim() : "";
    if (token.length > MAX_TOKEN_LENGTH) {
      return { ok: false, error: "Token is too long." };
    }
    if (enabled && !token) {
      return { ok: false, error: "Token is required when enabled." };
    }
    if (enabled && !url) {
      return { ok: false, error: "URL is required when enabled." };
    }

    // The service knows a key by the room it was made for. Taken along to a
    // new room, the key keeps that name until another key is filled in.
    let keyRoom = null;
    if (input.keyRoom !== undefined) {
      keyRoom = validRoom(input.keyRoom);
      if (!keyRoom) return { ok: false, error: "Invalid room." };
    }
    const rooms = loadRooms();
    const before = rooms.get(key);
    if (!keyRoom && token && before && before.token === token) {
      keyRoom = before.keyRoom || null;
    }
    const kept = keyRoom && keyRoom !== key ? { keyRoom } : {};
    rooms.set(key, { enabled, url, token, ...kept });
    try {
      saveRooms(rooms);
    } catch {
      return { ok: false, error: "Couldn't save cloud whisper settings." };
    }
    return { ok: true, room: key, enabled, url, token, ...kept };
  }

  /** Delete a room's address and token. False when that failed. */
  function forgetRoom(room) {
    const key = validRoom(room);
    if (!key) return false;
    const rooms = loadRooms();
    if (!rooms.delete(key)) return true;
    try {
      saveRooms(rooms);
      return true;
    } catch {
      return false;
    }
  }

  return { getConfig, setConfig, forgetRoom };
}

module.exports = {
  createCloudWhisperConfig,
  normalizeCloudWhisperUrl,
  MAX_ROOM_LENGTH,
  MAX_URL_LENGTH,
  MAX_TOKEN_LENGTH,
};
