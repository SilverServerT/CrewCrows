import { describe, expect, it } from "vitest";
import {
  addConnection,
  connectionScheme,
  connectionToBridgeExport,
  connectionToBridgeJson,
  loadConnections,
  removeConnection,
  saveConnections,
  updateConnection,
  validateConnection,
  probeConnection,
  type ConnectionEntry,
  type ConnectionInput,
} from "./connections";
import type { CrewStorage } from "./crews";
import { version as CREW_VERSION } from "../../package.json";

function fakeStorage(initial: Record<string, string> = {}): CrewStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const baseInput: ConnectionInput = {
  name: "  Local API  ",
  kind: "api",
  url: "https://api.example.com/v1",
};

describe("validateConnection", () => {
  it("trims and normalizes a valid entry, dropping empty optionals", () => {
    const result = validateConnection({
      ...baseInput,
      note: "  ",
      crewId: "",
      tags: ["  Local ", "local", "", "TTS"],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      name: "Local API",
      kind: "api",
      url: "https://api.example.com/v1",
      tags: ["Local", "TTS"],
    });
  });

  it("canonicalizes a bare origin URL", () => {
    const result = validateConnection({
      name: "Site",
      kind: "web",
      url: "https://example.com",
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.url).toBe("https://example.com/");
  });

  it("rejects empty names, bad kinds, and overlong fields", () => {
    expect(validateConnection({ ...baseInput, name: " " }).ok).toBe(false);
    expect(
      validateConnection({ ...baseInput, name: "x".repeat(61) }).ok,
    ).toBe(false);
    expect(
      validateConnection({
        ...baseInput,
        kind: "carrier-pigeon" as ConnectionInput["kind"],
      }).ok,
    ).toBe(false);
    expect(
      validateConnection({ ...baseInput, url: `https://example.com/${"a".repeat(2100)}` }).ok,
    ).toBe(false);
    expect(
      validateConnection({ ...baseInput, tags: ["x".repeat(33)] }).ok,
    ).toBe(false);
    expect(
      validateConnection({
        ...baseInput,
        tags: ["a", "b", "c", "d", "e", "f", "g", "h", "i"],
      }).ok,
    ).toBe(false);
  });

  it("only allows http/https/ws/wss URLs with a host", () => {
    for (const url of [
      "ftp://example.com",
      "javascript:alert(1)",
      "example.com",
      "https://",
      "ws://",
    ]) {
      expect(validateConnection({ ...baseInput, url }).ok).toBe(false);
    }
    expect(
      validateConnection({ ...baseInput, url: "wss://socket.example.com/live" }).ok,
    ).toBe(true);
  });

  it("rejects embedded credentials", () => {
    const result = validateConnection({
      ...baseInput,
      url: "https://user:secret@example.com/api",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("credentials");
  });
});

describe("connection storage", () => {
  it("round-trips through storage", () => {
    const storage = fakeStorage();
    const added = addConnection([], {
      ...baseInput,
      crewId: "crew-1",
      tags: ["local"],
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    saveConnections(added.connections, storage);
    expect(loadConnections(storage)).toEqual(added.connections);
  });

  it("skips corrupt entries and dedupes by id and by kind+url+name", () => {
    const good: ConnectionEntry = {
      id: "conn-a",
      name: "Local API",
      kind: "api",
      url: "https://api.example.com/v1",
    };
    const storage = fakeStorage({
      "crew.connections.v1": JSON.stringify([
        good,
        { ...good }, // duplicate id + key
        { ...good, id: "conn-b" }, // duplicate key
        { id: "conn-c", name: "Bad", kind: "web", url: "ftp://x.example" },
        "nonsense",
        { name: "No id", kind: "web", url: "https://ok.example" },
      ]),
    });
    expect(loadConnections(storage)).toEqual([good]);
  });

  it("tolerates corrupt storage JSON", () => {
    const storage = fakeStorage({ "crew.connections.v1": "{nope" });
    expect(loadConnections(storage)).toEqual([]);
  });
});

describe("add/update/remove", () => {
  it("adds with a generated id and rejects duplicates", () => {
    const first = addConnection([], baseInput);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.connection.id).toMatch(/^conn-[a-z0-9]+$/);
    const dupe = addConnection(first.connections, {
      ...baseInput,
      name: "local api",
    });
    expect(dupe.ok).toBe(false);
  });

  it("updates in place preserving id and order", () => {
    const a = addConnection([], baseInput);
    if (!a.ok) throw new Error("setup failed");
    const b = addConnection(a.connections, {
      name: "Other",
      kind: "web",
      url: "https://example.com",
    });
    if (!b.ok) throw new Error("setup failed");
    const updated = updateConnection(b.connections, a.connection.id, {
      ...baseInput,
      name: "Renamed",
      note: "hi",
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.connections.map((c) => c.id)).toEqual([
      a.connection.id,
      b.connection.id,
    ]);
    expect(updated.connection).toMatchObject({ name: "Renamed", note: "hi" });
    expect(removeConnection(updated.connections, a.connection.id)).toHaveLength(1);
  });
});

describe("bridge export", () => {
  it("emits exactly label/kind/base_url/scheme when optionals are unset", () => {
    const conn: ConnectionEntry = {
      id: "conn-a",
      name: "Local API",
      kind: "api",
      url: "https://api.example.com/v1/",
    };
    expect(connectionToBridgeExport(conn)).toEqual({
      label: "Local API",
      kind: "api",
      base_url: "https://api.example.com/v1/",
      scheme: "https",
      crew_version: CREW_VERSION,
    });
    expect(connectionToBridgeJson(conn)).toBe(
      `{"label":"Local API","kind":"api","base_url":"https://api.example.com/v1/","scheme":"https","crew_version":"${CREW_VERSION}"}`,
    );
  });

  it("includes crew_id/model/note only when set", () => {
    const conn: ConnectionEntry = {
      id: "conn-a",
      name: "Bot",
      kind: "bot",
      url: "wss://socket.example.com/live",
      crewId: "crew-1",
      model: "qwen3:8b",
      note: "speaks in the room",
      tags: ["not", "exported"],
    };
    expect(connectionToBridgeExport(conn)).toEqual({
      label: "Bot",
      kind: "bot",
      base_url: "wss://socket.example.com/live",
      scheme: "wss",
      crew_version: CREW_VERSION,
      crew_id: "crew-1",
      model: "qwen3:8b",
      note: "speaks in the room",
    });
  });

  it("derives schemes from the URL", () => {
    expect(connectionScheme("http://a.example")).toBe("http");
    expect(connectionScheme("ws://a.example")).toBe("ws");
    expect(connectionScheme("not a url")).toBe("");
  });

  it("exports llm/agent/mcp kinds verbatim", () => {
    for (const kind of ["llm", "agent", "mcp"] as const) {
      const checked = validateConnection({
        name: "Stack",
        kind,
        url: "http://localhost:11434",
      });
      expect(checked).toEqual({
        ok: true,
        value: { name: "Stack", kind, url: "http://localhost:11434/" },
      });
    }
  });
});

describe("probeConnection", () => {
  it("reports reachable with status and latency, sends no credentials", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const times = [1000, 1042];
    const result = await probeConnection(
      { url: "http://localhost:11434/api/tags" },
      {
        now: () => times.shift() ?? 2000,
        fetchFn: async (url, init) => {
          calls.push({ url: String(url), init });
          return { status: 200 } as Response;
        },
      },
    );
    expect(result).toEqual({ reachable: true, status: 200, latencyMs: 42 });
    expect(calls[0]?.init?.method).toBe("GET");
    expect(calls[0]?.init?.credentials).toBe("omit");
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("any HTTP status counts as reachable", async () => {
    const result = await probeConnection(
      { url: "http://localhost:9/nope" },
      {
        now: () => 0,
        fetchFn: async () => ({ status: 404 }) as Response,
      },
    );
    expect(result.reachable).toBe(true);
  });

  it("abort reads as timeout; other failures as network", async () => {
    const hanging = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      })) as typeof fetch;
    const timedOut = await probeConnection(
      { url: "http://localhost:9/slow" },
      { fetchFn: hanging, timeoutMs: 10, now: () => 0 },
    );
    expect(timedOut).toEqual({
      reachable: false,
      reason: "timeout",
      latencyMs: 0,
    });

    const failed = await probeConnection(
      { url: "http://localhost:9/down" },
      {
        now: () => 5,
        fetchFn: async () => {
          throw new TypeError("Failed to fetch");
        },
      },
    );
    expect(failed).toEqual({
      reachable: false,
      reason: "network",
      latencyMs: 0,
    });
  });
});
