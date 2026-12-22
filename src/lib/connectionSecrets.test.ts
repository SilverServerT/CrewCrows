import { describe, expect, it } from "vitest";
import {
  CONNECTION_SECRETS_KEY,
  deleteSecret,
  getSecret,
  hasSecret,
  loadSecrets,
  saveSecrets,
  setSecret,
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
});
