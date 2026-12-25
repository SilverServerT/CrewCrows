import type { CrewStorage } from "./crews";
import { getDesktop } from "./desktop";

/**
 * Per-connection secrets (API keys / Basic passwords), stored under
 * their OWN localStorage key — never inside a ConnectionEntry, never
 * in connectionToBridgeExport, never logged.
 *
 * At rest in Electron, values are sealed with OS-backed `safeStorage`
 * via the narrow preload bridge (`sealSecret`/`unsealSecret`, synchronous
 * IPC to the main process). Legacy plaintext records stay readable and
 * are re-encrypted on read when sealing is available. When safeStorage is unavailable (plain browser dev, Linux without a keyring)
 * or sealing fails, the old plaintext behavior is kept (never a fake sealed
 * record). Encrypted records fail closed (undefined)
 * when decryption is unavailable, without dropping or rewriting the
 * stored record. The public get/set/has/delete/load/save interface is
 * unchanged.
 */

export const CONNECTION_SECRETS_KEY = "crew.connections.secrets.v1";

export type ConnectionSecret = {
  secret: string;
  username?: string;
};

export type ConnectionSecrets = Record<string, ConnectionSecret>;

/** Narrow subset of window.crewDesktop used here (injectable for tests). */
export type SecretCryptoBridge = {
  sealSecret: (plain: string) => string | null;
  unsealSecret: (sealed: string) => string | null;
};

const SECRET_MAX_LENGTH = 512;
const USERNAME_MAX_LENGTH = 64;
const SEALED_MAX_LENGTH = 8192;
const BASE64_RE = /^[A-Za-z0-9+/]+=*$/;

type StoredSealedRecord = {
  v: 2;
  enc: "base64";
  sealed: string;
  username?: string;
};

type ParsedStored =
  | { kind: "plain"; entry: ConnectionSecret }
  | { kind: "sealed"; sealed: string; username?: string };

function defaultStorage(): CrewStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function defaultBridge(): SecretCryptoBridge | null {
  try {
    return getDesktop();
  } catch {
    return null;
  }
}

function cleanUsername(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > USERNAME_MAX_LENGTH) return undefined;
  // A Basic username can't contain ':' or control chars.
  if (/[\s:]/.test(trimmed)) return undefined;
  for (const ch of trimmed) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code === 127) return undefined;
  }
  return trimmed;
}

function cleanSecretEntry(value: unknown): ConnectionSecret | null {
  // Tolerate a bare string value (forward/back-compat with a plain
  // id→secret map) by wrapping it.
  if (typeof value === "string") {
    const secret = value.trim();
    return secret ? { secret: secret.slice(0, SECRET_MAX_LENGTH) } : null;
  }
  if (!value || typeof value !== "object") return null;
  const obj = value as Record<string, unknown>;
  if (typeof obj.secret !== "string") return null;
  const secret = obj.secret.trim();
  if (!secret) return null;
  const username = cleanUsername(obj.username);
  return {
    secret: secret.slice(0, SECRET_MAX_LENGTH),
    ...(username ? { username } : {}),
  };
}

function validSealedString(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  if (value.length > SEALED_MAX_LENGTH || value.length % 4 !== 0) return null;
  if (!BASE64_RE.test(value)) return null;
  return value;
}

function parseSealedRecord(obj: Record<string, unknown>): ParsedStored | null {
  if (obj.v !== 2 || obj.enc !== "base64") return null;
  const sealed = validSealedString(obj.sealed);
  if (!sealed) return null;
  const username = cleanUsername(obj.username);
  return { kind: "sealed", sealed, ...(username ? { username } : {}) };
}

function parseStoredValue(value: unknown): ParsedStored | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if (obj.v === 2 || obj.enc !== undefined || obj.sealed !== undefined) {
      return parseSealedRecord(obj);
    }
  }
  const entry = cleanSecretEntry(value);
  return entry ? { kind: "plain", entry } : null;
}

function trySeal(plain: string, bridge: SecretCryptoBridge | null): string | null {
  if (!bridge || typeof bridge.sealSecret !== "function") return null;
  try {
    return validSealedString(bridge.sealSecret(plain));
  } catch {
    return null;
  }
}

/** False when keys are saved as readable text: no password store here. */
export function areKeysProtected(
  bridge: SecretCryptoBridge | null = defaultBridge(),
): boolean {
  return trySeal("check", bridge) !== null;
}

function tryUnseal(
  sealed: string,
  bridge: SecretCryptoBridge | null,
): string | null {
  if (!bridge || typeof bridge.unsealSecret !== "function") return null;
  try {
    const plain = bridge.unsealSecret(sealed);
    if (typeof plain !== "string") return null;
    const secret = plain.trim();
    return secret ? secret.slice(0, SECRET_MAX_LENGTH) : null;
  } catch {
    return null;
  }
}

function sealedRecord(
  sealed: string,
  username?: string,
): StoredSealedRecord {
  return {
    v: 2,
    enc: "base64",
    sealed,
    ...(username ? { username } : {}),
  };
}

function encodeEntry(
  entry: ConnectionSecret,
  bridge: SecretCryptoBridge | null,
): unknown {
  const sealed = trySeal(entry.secret, bridge);
  if (sealed) return sealedRecord(sealed, entry.username);
  // safeStorage unavailable: preserve legacy plaintext behavior.
  return {
    secret: entry.secret,
    ...(entry.username ? { username: entry.username } : {}),
  };
}

/**
 * Ids of connections with a readable key, per storage. Dropped on every write
 * below, so callers that only ask "is there a key?" (every AppShell render)
 * do not decrypt again. Holds ids only, never key material. With a stored key
 * that cannot be decrypted (keyring still locked) the result expires, so the
 * key is noticed once the keyring opens.
 */
const idsWithSecretCache = new WeakMap<
  CrewStorage,
  { ids: ReadonlySet<string>; expiresAt: number }
>();
export const UNREADABLE_SECRET_RETRY_MS = 60_000;

function readRawMap(storage: CrewStorage): Record<string, unknown> {
  try {
    const raw = storage.getItem(CONNECTION_SECRETS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return { ...(parsed as Record<string, unknown>) };
  } catch {
    return {};
  }
}

function writeRawMap(
  storage: CrewStorage,
  raw: Record<string, unknown>,
): void {
  idsWithSecretCache.delete(storage);
  try {
    storage.setItem(CONNECTION_SECRETS_KEY, JSON.stringify(raw));
  } catch {
    // Persistence is best-effort.
  }
}

export function loadSecrets(
  storage: CrewStorage | null = defaultStorage(),
  bridge: SecretCryptoBridge | null = defaultBridge(),
): ConnectionSecrets {
  if (!storage) return {};
  const rawMap = readRawMap(storage);
  const out: ConnectionSecrets = {};
  const nextRaw: Record<string, unknown> = { ...rawMap };
  let migrated = false;
  for (const [id, value] of Object.entries(rawMap)) {
    if (!id) continue;
    const stored = parseStoredValue(value);
    if (!stored) continue;
    if (stored.kind === "plain") {
      out[id] = stored.entry;
      // Migrate legacy plaintext to safeStorage when available; keep
      // the plaintext record untouched if sealing is unavailable.
      const sealed = trySeal(stored.entry.secret, bridge);
      if (sealed) {
        nextRaw[id] = sealedRecord(sealed, stored.entry.username);
        migrated = true;
      }
    } else {
      const plain = tryUnseal(stored.sealed, bridge);
      // Fail closed on encrypted records we can't decrypt, but leave
      // the stored record itself untouched (no data loss).
      if (!plain) continue;
      out[id] = {
        secret: plain,
        ...(stored.username ? { username: stored.username } : {}),
      };
    }
  }
  if (migrated) writeRawMap(storage, nextRaw);
  return out;
}

export function saveSecrets(
  secrets: ConnectionSecrets,
  storage: CrewStorage | null = defaultStorage(),
  bridge: SecretCryptoBridge | null = defaultBridge(),
): void {
  if (!storage) return;
  idsWithSecretCache.delete(storage);
  try {
    const cleaned: Record<string, unknown> = {};
    for (const [id, value] of Object.entries(secrets)) {
      if (!id) continue;
      const entry = cleanSecretEntry(value);
      if (entry) cleaned[id] = encodeEntry(entry, bridge);
    }
    // Preserve encrypted records that we cannot currently decrypt (e.g.
    // safeStorage backend unavailable) instead of silently dropping them.
    const rawMap = readRawMap(storage);
    for (const [id, value] of Object.entries(rawMap)) {
      if (id in cleaned) continue;
      const stored = parseStoredValue(value);
      if (stored?.kind === "sealed" && !tryUnseal(stored.sealed, bridge)) {
        cleaned[id] = value;
      }
    }
    // Persist encrypted values when sealing worked; legacy plaintext
    // shape otherwise (browser dev / no keyring).
    storage.setItem(CONNECTION_SECRETS_KEY, JSON.stringify(cleaned));
  } catch {
    // Persistence is best-effort.
  }
}

export function getSecret(
  id: string,
  storage: CrewStorage | null = defaultStorage(),
  bridge: SecretCryptoBridge | null = defaultBridge(),
): ConnectionSecret | undefined {
  if (!id) return undefined;
  return loadSecrets(storage, bridge)[id];
}

export function hasSecret(
  id: string,
  storage: CrewStorage | null = defaultStorage(),
  bridge: SecretCryptoBridge | null = defaultBridge(),
): boolean {
  return Boolean(getSecret(id, storage, bridge)?.secret);
}

function hasUnreadableSecret(
  storage: CrewStorage,
  ids: ReadonlySet<string>,
): boolean {
  return Object.entries(readRawMap(storage)).some(
    ([id, value]) =>
      Boolean(id) && !ids.has(id) && parseStoredValue(value)?.kind === "sealed",
  );
}

/** Which connections have a readable key; decrypts once per change. */
export function connectionIdsWithSecret(
  storage: CrewStorage | null = defaultStorage(),
  bridge: SecretCryptoBridge | null = defaultBridge(),
  now: number = Date.now(),
): ReadonlySet<string> {
  if (!storage) return new Set();
  const cached = idsWithSecretCache.get(storage);
  if (cached && now < cached.expiresAt) return cached.ids;
  const ids = new Set(Object.keys(loadSecrets(storage, bridge)));
  const expiresAt = hasUnreadableSecret(storage, ids)
    ? now + UNREADABLE_SECRET_RETRY_MS
    : Infinity;
  idsWithSecretCache.set(storage, { ids, expiresAt });
  return ids;
}

/** Store (trimmed) or — with an empty/missing secret — remove. */
export function setSecret(
  id: string,
  value: ConnectionSecret,
  storage: CrewStorage | null = defaultStorage(),
  bridge: SecretCryptoBridge | null = defaultBridge(),
): void {
  if (!id || !storage) return;
  const entry = cleanSecretEntry(value);
  // Preserve every other stored record verbatim (including encrypted
  // entries we can't currently decrypt).
  const rawMap = readRawMap(storage);
  if (entry) rawMap[id] = encodeEntry(entry, bridge);
  else delete rawMap[id];
  writeRawMap(storage, rawMap);
}

export function deleteSecret(
  id: string,
  storage: CrewStorage | null = defaultStorage(),
): void {
  if (!id || !storage) return;
  const rawMap = readRawMap(storage);
  if (!(id in rawMap)) return;
  delete rawMap[id];
  writeRawMap(storage, rawMap);
}
