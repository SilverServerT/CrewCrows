import type { CrewStorage } from "./crews";

/**
 * Per-connection secrets (API keys / Basic passwords), stored under
 * their OWN localStorage key — never inside a ConnectionEntry, never
 * in connectionToBridgeExport, never logged. Precedent: the whisper
 * token's dedicated key (src/lib/whisper.ts). Same accepted risk
 * profile for P1: plaintext in this device's Electron profile,
 * deletable per connection, only read at explicit Test/Fetch-models
 * click time. A safeStorage vault remains a possible fast-follow;
 * this interface (get/set/has/delete) stays identical if it lands.
 */

export const CONNECTION_SECRETS_KEY = "crew.connections.secrets.v1";

export type ConnectionSecret = {
  secret: string;
  username?: string;
};

export type ConnectionSecrets = Record<string, ConnectionSecret>;

const SECRET_MAX_LENGTH = 512;
const USERNAME_MAX_LENGTH = 64;

function defaultStorage(): CrewStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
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

export function loadSecrets(
  storage: CrewStorage | null = defaultStorage(),
): ConnectionSecrets {
  if (!storage) return {};
  try {
    const raw = storage.getItem(CONNECTION_SECRETS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: ConnectionSecrets = {};
    for (const [id, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (!id) continue;
      const entry = cleanSecretEntry(value);
      if (entry) out[id] = entry;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveSecrets(
  secrets: ConnectionSecrets,
  storage: CrewStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const cleaned: ConnectionSecrets = {};
    for (const [id, value] of Object.entries(secrets)) {
      if (!id) continue;
      const entry = cleanSecretEntry(value);
      if (entry) cleaned[id] = entry;
    }
    storage.setItem(CONNECTION_SECRETS_KEY, JSON.stringify(cleaned));
  } catch {
    // Persistence is best-effort.
  }
}

export function getSecret(
  id: string,
  storage: CrewStorage | null = defaultStorage(),
): ConnectionSecret | undefined {
  if (!id) return undefined;
  return loadSecrets(storage)[id];
}

export function hasSecret(
  id: string,
  storage: CrewStorage | null = defaultStorage(),
): boolean {
  return Boolean(getSecret(id, storage)?.secret);
}

/** Store (trimmed) or — with an empty/missing secret — remove. */
export function setSecret(
  id: string,
  value: ConnectionSecret,
  storage: CrewStorage | null = defaultStorage(),
): void {
  if (!id) return;
  const entry = cleanSecretEntry(value);
  const secrets = loadSecrets(storage);
  if (entry) secrets[id] = entry;
  else delete secrets[id];
  saveSecrets(secrets, storage);
}

export function deleteSecret(
  id: string,
  storage: CrewStorage | null = defaultStorage(),
): void {
  if (!id) return;
  const secrets = loadSecrets(storage);
  if (!(id in secrets)) return;
  delete secrets[id];
  saveSecrets(secrets, storage);
}
