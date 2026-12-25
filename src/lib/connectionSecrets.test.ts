import { describe, expect, it } from "vitest";
import {
  CONNECTION_SECRETS_KEY,
  areKeysProtected,
  connectionIdsWithSecret,
  deleteSecret,
  getSecret,
  hasSecret,
  loadSecrets,
  saveSecrets,
  setSecret,
  UNREADABLE_SECRET_RETRY_MS,
  type SecretCryptoBridge,
} from "./connectionSecrets";
import {
  CONNECTIONS_KEY,
  connectionToBridgeExport,
  connectionToBridgeJson,
  type ConnectionEntry,
} from "./connections";
import type { CrewStorage } from "./crews";

function fakeStorage(initial: Record<string, string> = {}): CrewStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

function fakeBridge(): SecretCryptoBridge {
  return {
    sealSecret: (plain) => btoa(`sealed:${plain}`),
    unsealSecret: (sealed) => {
      try {
        const decoded = atob(sealed);
        return decoded.startsWith("sealed:") ? decoded.slice(7) : null;
      } catch {
        return null;
      }
    },
  };
}

describe("areKeysProtected", () => {
  it("is false when the device cannot seal a key", () => {
    expect(areKeysProtected(fakeBridge())).toBe(true);
    expect(areKeysProtected({ ...fakeBridge(), sealSecret: () => null })).toBe(
      false,
    );
    expect(areKeysProtected(null)).toBe(false);
  });
});

describe("connectionSecrets", () => {
  it("round-trips set/get/has/delete under its own storage key", () => {
    const storage = fakeStorage();
    expect(getSecret("conn-a", storage)).toBeUndefined();
    expect(hasSecret("conn-a", storage)).toBe(false);

    setSecret("conn-a", { secret: "sk-test-123" }, storage);
    expect(getSecret("conn-a", storage)).toEqual({ secret: "sk-test-123" });
    expect(hasSecret("conn-a", storage)).toBe(true);

    setSecret("conn-b", { secret: "pw", username: "opencode" }, storage);
    expect(getSecret("conn-b", storage)).toEqual({
      secret: "pw",
      username: "opencode",
    });

    // Stored under the dedicated key only — never the connections key.
    expect(storage.getItem(CONNECTION_SECRETS_KEY)).toContain("sk-test-123");
    expect(storage.getItem(CONNECTIONS_KEY)).toBeNull();

    deleteSecret("conn-a", storage);
    expect(getSecret("conn-a", storage)).toBeUndefined();
    expect(hasSecret("conn-b", storage)).toBe(true);
  });

  it("loadSecrets/saveSecrets round-trip and tolerate corruption", () => {
    const storage = fakeStorage();
    saveSecrets(
      { "conn-a": { secret: "one" }, "conn-b": { secret: "two", username: "u" } },
      storage,
    );
    expect(loadSecrets(storage)).toEqual({
      "conn-a": { secret: "one" },
      "conn-b": { secret: "two", username: "u" },
    });
    const corrupt = fakeStorage({ [CONNECTION_SECRETS_KEY]: "{nope" });
    expect(loadSecrets(corrupt)).toEqual({});
    const bare = fakeStorage({
      [CONNECTION_SECRETS_KEY]: JSON.stringify({ "conn-a": "plain-secret" }),
    });
    expect(loadSecrets(bare)).toEqual({ "conn-a": { secret: "plain-secret" } });
  });

  it("empty secret removes; overlong secrets cap; bad usernames drop", () => {
    const storage = fakeStorage();
    setSecret("conn-a", { secret: "keep" }, storage);
    setSecret("conn-a", { secret: "  " }, storage);
    expect(getSecret("conn-a", storage)).toBeUndefined();

    setSecret("conn-b", { secret: "x".repeat(600) }, storage);
    expect(getSecret("conn-b", storage)?.secret).toHaveLength(512);

    setSecret("conn-c", { secret: "pw", username: "bad:user" }, storage);
    expect(getSecret("conn-c", storage)).toEqual({ secret: "pw" });
  });

  it("secrets never leak into the bridge export", () => {
    const storage = fakeStorage();
    const conn: ConnectionEntry = {
      id: "conn-a",
      name: "OpenAI",
      kind: "llm",
      url: "https://api.openai.com/v1",
      templateId: "openai",
    };
    setSecret("conn-a", { secret: "sk-super-secret-value" }, storage);
    // The secret exists in its store…
    expect(hasSecret("conn-a", storage)).toBe(true);
    // …but the export shape is unchanged and carries none of it.
    expect(Object.keys(connectionToBridgeExport(conn))).toEqual([
      "label",
      "kind",
      "base_url",
      "scheme",
      "crew_version",
    ]);
    const json = connectionToBridgeJson(conn);
    expect(json).not.toContain("sk-super-secret-value");
    expect(json).not.toContain("secret");
    expect(json).not.toContain("templateId");
    expect(json).not.toContain("openai\"");
  });

  it("encrypts secrets at rest and round-trips through the bridge", () => {
    const storage = fakeStorage();
    const bridge = fakeBridge();
    setSecret("conn-a", { secret: "sk-encrypted-123" }, storage, bridge);
    setSecret("conn-b", { secret: "pw", username: "opencode" }, storage, bridge);
    const raw = storage.getItem(CONNECTION_SECRETS_KEY) ?? "";
    expect(raw).not.toContain("sk-encrypted-123");
    expect(raw).not.toContain('"secret":"pw"');
    const parsed = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    expect(parsed["conn-a"].v).toBe(2);
    expect(parsed["conn-a"].enc).toBe("base64");
    expect(parsed["conn-b"].username).toBe("opencode");
    expect(getSecret("conn-a", storage, bridge)).toEqual({
      secret: "sk-encrypted-123",
    });
    expect(getSecret("conn-b", storage, bridge)).toEqual({
      secret: "pw",
      username: "opencode",
    });
    expect(hasSecret("conn-b", storage, bridge)).toBe(true);
    expect(loadSecrets(storage, bridge)).toEqual({
      "conn-a": { secret: "sk-encrypted-123" },
      "conn-b": { secret: "pw", username: "opencode" },
    });

    saveSecrets({ "conn-c": { secret: "via-save" } }, storage, bridge);
    expect(storage.getItem(CONNECTION_SECRETS_KEY)).not.toContain("via-save");
    expect(getSecret("conn-c", storage, bridge)).toEqual({ secret: "via-save" });

    deleteSecret("conn-b", storage);
    expect(getSecret("conn-b", storage, bridge)).toBeUndefined();
  });

  it("decrypts once per change to tell which connections have a key", () => {
    const storage = fakeStorage();
    const plain = fakeBridge();
    let reads = 0;
    const bridge: SecretCryptoBridge = {
      ...plain,
      unsealSecret: (sealed) => {
        reads += 1;
        return plain.unsealSecret(sealed);
      },
    };
    const ids = () => [...connectionIdsWithSecret(storage, bridge)];
    setSecret("conn-a", { secret: "sk-a" }, storage, bridge);
    setSecret("conn-b", { secret: "sk-b" }, storage, bridge);
    expect(ids()).toEqual(["conn-a", "conn-b"]);
    expect(ids()).toEqual(["conn-a", "conn-b"]);
    expect(reads).toBe(2);

    setSecret("conn-c", { secret: "sk-c" }, storage, bridge);
    expect(ids()).toEqual(["conn-a", "conn-b", "conn-c"]);
    deleteSecret("conn-a", storage);
    expect(ids()).toEqual(["conn-b", "conn-c"]);
    saveSecrets({ "conn-d": { secret: "sk-d" } }, storage, bridge);
    expect(ids()).toEqual(["conn-d"]);
  });

  it("counts a key that cannot be decrypted as missing", () => {
    const storage = fakeStorage();
    setSecret("conn-a", { secret: "sk-a" }, storage, fakeBridge());
    expect(connectionIdsWithSecret(storage, null).size).toBe(0);
  });

  it("retries an unreadable key after a while, not on every call", () => {
    const storage = fakeStorage();
    const bridge = fakeBridge();
    setSecret("conn-a", { secret: "sk-a" }, storage, bridge);
    const sizeAt = (now: number, b: SecretCryptoBridge | null) =>
      connectionIdsWithSecret(storage, b, now).size;
    expect(sizeAt(0, null)).toBe(0);
    expect(sizeAt(UNREADABLE_SECRET_RETRY_MS - 1, bridge)).toBe(0);
    expect(sizeAt(UNREADABLE_SECRET_RETRY_MS, bridge)).toBe(1);
    // Readable now, so it stays cached.
    expect(sizeAt(UNREADABLE_SECRET_RETRY_MS * 9, null)).toBe(1);
  });

  it("reads legacy plaintext records and migrates them on read", () => {
    const legacyRaw = JSON.stringify({
      "conn-a": { secret: "legacy-secret", username: "user" },
      "conn-b": "bare-secret",
    });
    const plainStorage = fakeStorage({ [CONNECTION_SECRETS_KEY]: legacyRaw });
    expect(getSecret("conn-a", plainStorage, null)).toEqual({
      secret: "legacy-secret",
      username: "user",
    });
    expect(getSecret("conn-b", plainStorage, null)).toEqual({
      secret: "bare-secret",
    });
    expect(plainStorage.getItem(CONNECTION_SECRETS_KEY)).toBe(legacyRaw);

    const storage = fakeStorage({ [CONNECTION_SECRETS_KEY]: legacyRaw });
    const bridge = fakeBridge();
    expect(getSecret("conn-a", storage, bridge)).toEqual({
      secret: "legacy-secret",
      username: "user",
    });
    const migrated = storage.getItem(CONNECTION_SECRETS_KEY) ?? "";
    expect(migrated).not.toContain("legacy-secret");
    expect(migrated).not.toContain("bare-secret");
    const parsed = JSON.parse(migrated) as Record<string, Record<string, unknown>>;
    expect(parsed["conn-a"].v).toBe(2);
    expect(parsed["conn-a"].username).toBe("user");
    expect(parsed["conn-b"].v).toBe(2);
    expect(getSecret("conn-a", storage, bridge)).toEqual({
      secret: "legacy-secret",
      username: "user",
    });
    expect(getSecret("conn-b", storage, bridge)).toEqual({
      secret: "bare-secret",
    });
  });

  it("fails closed for encrypted records when the bridge is unavailable or fails", () => {
    const storage = fakeStorage();
    const bridge = fakeBridge();
    setSecret("conn-a", { secret: "top-secret" }, storage, bridge);
    const before = storage.getItem(CONNECTION_SECRETS_KEY);
    const unavailable: SecretCryptoBridge = {
      sealSecret: () => null,
      unsealSecret: () => null,
    };
    const throwing: SecretCryptoBridge = {
      sealSecret: () => {
        throw new Error("no keyring");
      },
      unsealSecret: () => {
        throw new Error("no keyring");
      },
    };
    expect(getSecret("conn-a", storage, null)).toBeUndefined();
    expect(getSecret("conn-a", storage, unavailable)).toBeUndefined();
    expect(getSecret("conn-a", storage, throwing)).toBeUndefined();
    expect(hasSecret("conn-a", storage, throwing)).toBe(false);
    expect(storage.getItem(CONNECTION_SECRETS_KEY)).toBe(before);

    // A write for another id must not drop the undecryptable record.
    setSecret("conn-b", { secret: "other" }, storage, unavailable);
    const after = JSON.parse(
      storage.getItem(CONNECTION_SECRETS_KEY) ?? "{}",
    ) as Record<string, unknown>;
    expect(after["conn-a"]).toBeDefined();
    expect(getSecret("conn-a", storage, bridge)).toEqual({
      secret: "top-secret",
    });
  });

  it("keeps plaintext behavior when safeStorage is unavailable", () => {
    const storage = fakeStorage();
    const unavailable: SecretCryptoBridge = {
      sealSecret: () => null,
      unsealSecret: () => null,
    };
    setSecret("conn-a", { secret: "plain-fallback" }, storage, unavailable);
    expect(storage.getItem(CONNECTION_SECRETS_KEY)).toContain("plain-fallback");
    expect(getSecret("conn-a", storage, unavailable)).toEqual({
      secret: "plain-fallback",
    });
  });

  it("migration preserves records it cannot decrypt", () => {
    const bridge = fakeBridge();
    const storage = fakeStorage();
    setSecret("sealed", { secret: "sealed-secret" }, storage, bridge);
    const current = JSON.parse(
      storage.getItem(CONNECTION_SECRETS_KEY) ?? "{}",
    ) as Record<string, unknown>;
    current.legacy = { secret: "legacy-secret" };
    storage.setItem(CONNECTION_SECRETS_KEY, JSON.stringify(current));

    const sealOnly: SecretCryptoBridge = {
      sealSecret: bridge.sealSecret,
      unsealSecret: () => null,
    };
    expect(loadSecrets(storage, sealOnly)).toEqual({
      legacy: { secret: "legacy-secret" },
    });
    const raw = storage.getItem(CONNECTION_SECRETS_KEY) ?? "";
    expect(raw).not.toContain("legacy-secret");
    const parsed = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    expect(parsed.sealed.v).toBe(2);
    expect(parsed.legacy.v).toBe(2);
    expect(getSecret("sealed", storage, bridge)).toEqual({
      secret: "sealed-secret",
    });
  });
});
