import { describe, expect, it } from "vitest";
import {
  addConnection,
  connectionScheme,
  connectionToBridgeExport,
  connectionToBridgeJson,
  fetchModelOptions,
  fetchModels,
  fetchVoiceOptions,
  isConnectionEnabled,
  mcpConnectionsForJob,
  isStdioUrl,
  joinUrlPath,
  loadConnections,
  parseModelList,
  probeSummary,
  removeConnection,
  saveConnections,
  updateConnection,
  validateConnection,
  probeConnection,
  type ConnectionEntry,
  type ConnectionInput,
  type NetFetchArgs,
  type NetFetchResult,
} from "./connections";
import { templateById } from "./connectionTemplates";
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

  it("only allows http/https/ws/wss/stdio URLs with a host", () => {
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

  it("accepts stdio:// command lines, trimming and rejecting control chars", () => {
    const ok = validateConnection({
      name: "  Local MCP  ",
      kind: "mcp",
      url: "  stdio://npx -y @modelcontextprotocol/server-everything  ",
      templateId: "mcp-stdio",
    });
    expect(ok).toEqual({
      ok: true,
      value: {
        name: "Local MCP",
        kind: "mcp",
        url: "stdio://npx -y @modelcontextprotocol/server-everything",
        templateId: "mcp-stdio",
      },
    });
    if (ok.ok) {
      expect(isStdioUrl(ok.value.url)).toBe(true);
    }
    for (const url of ["stdio://", "stdio://   ", "stdio: npx foo", "stdio://npx\nrm -rf /"]) {
      expect(validateConnection({ ...baseInput, url }).ok).toBe(false);
    }
    expect(isStdioUrl("https://example.com")).toBe(false);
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
    expect(connectionScheme("stdio://npx -y server")).toBe("stdio");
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

describe("templateId validation and storage", () => {
  it("accepts + preserves a valid templateId, rejects malformed ones", () => {
    const ok = validateConnection({ ...baseInput, templateId: "openai" });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.templateId).toBe("openai");
    expect(
      validateConnection({ ...baseInput, templateId: "Bad Slug!" }).ok,
    ).toBe(false);
    expect(
      validateConnection({ ...baseInput, templateId: "x".repeat(33) }).ok,
    ).toBe(false);
  });

  it("round-trips templateId through storage", () => {
    const storage = fakeStorage();
    const added = addConnection([], { ...baseInput, templateId: "ollama" });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    saveConnections(added.connections, storage);
    expect(loadConnections(storage)).toEqual(added.connections);
  });

  it("loads entries stored without templateId (back-compat)", () => {
    const legacy: ConnectionEntry = {
      id: "conn-legacy",
      name: "Local API",
      kind: "api",
      url: "https://api.example.com/v1",
    };
    const storage = fakeStorage({
      "crew.connections.v1": JSON.stringify([legacy]),
    });
    expect(loadConnections(storage)).toEqual([legacy]);
  });

  it("drops a malformed stored templateId but keeps the entry", () => {
    const storage = fakeStorage({
      "crew.connections.v1": JSON.stringify([
        {
          id: "conn-a",
          name: "Local API",
          kind: "api",
          url: "https://api.example.com/v1",
          templateId: "BAD SLUG!!",
        },
      ]),
    });
    const loaded = loadConnections(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.templateId).toBeUndefined();
  });
});

function captureFetch(response: { status: number; text?: () => Promise<string> }) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return response as Response;
  }) as typeof fetch;
  return { calls, fetchFn };
}

describe("joinUrlPath", () => {
  it("joins base + probe path without duplicating the /v1 prefix", () => {
    expect(joinUrlPath("http://localhost:1234/v1", "/v1/models")).toBe(
      "http://localhost:1234/v1/models",
    );
    expect(joinUrlPath("https://api.openai.com/v1", "/v1/models")).toBe(
      "https://api.openai.com/v1/models",
    );
    expect(joinUrlPath("https://api.groq.com/openai/v1", "/v1/models")).toBe(
      "https://api.groq.com/openai/v1/models",
    );
    expect(
      joinUrlPath(
        "https://generativelanguage.googleapis.com/v1beta/openai",
        "/v1beta/openai/models",
      ),
    ).toBe("https://generativelanguage.googleapis.com/v1beta/openai/models");
    expect(joinUrlPath("http://localhost:11434", "/api/tags")).toBe(
      "http://localhost:11434/api/tags",
    );
  });

  it("handles origin-only bases and empty (MCP) paths", () => {
    expect(joinUrlPath("http://localhost:1234", "/v1/models")).toBe(
      "http://localhost:1234/v1/models",
    );
    expect(joinUrlPath("https://mcp.context7.com/mcp", "")).toBe(
      "https://mcp.context7.com/mcp",
    );
    expect(joinUrlPath("http://localhost:11434/", "/api/tags")).toBe(
      "http://localhost:11434/api/tags",
    );
  });
});

describe("template-aware probeConnection", () => {
  it("sends Bearer auth for bearer templates", async () => {
    const { calls, fetchFn } = captureFetch({ status: 200 });
    const result = await probeConnection(
      { url: "https://api.openai.com/v1", templateId: "openai" },
      { fetchFn, secret: "sk-x", now: () => 0 },
    );
    expect(result.reachable).toBe(true);
    expect(calls[0]?.url).toBe("https://api.openai.com/v1/models");
    const headers = (calls[0]?.init?.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk-x");
  });

  it("sends x-api-key + anthropic-version for Anthropic", async () => {
    const { calls, fetchFn } = captureFetch({ status: 200 });
    await probeConnection(
      { url: "https://api.anthropic.com/v1", templateId: "anthropic" },
      { fetchFn, secret: "sk-ant", now: () => 0 },
    );
    const headers = calls[0]?.init?.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("sk-ant");
    expect(headers["anthropic-version"]).toBe("2023-06-01");
    expect(calls[0]?.url).toBe("https://api.anthropic.com/v1/models");
  });

  it("sends xi-api-key for ElevenLabs and probes /v1/voices", async () => {
    const { calls, fetchFn } = captureFetch({ status: 200 });
    await probeConnection(
      { url: "https://api.elevenlabs.io", templateId: "elevenlabs" },
      { fetchFn, secret: "xi-secret", now: () => 0 },
    );
    expect(calls[0]?.url).toBe("https://api.elevenlabs.io/v1/voices");
    const headers = calls[0]?.init?.headers as Record<string, string>;
    expect(headers["xi-api-key"]).toBe("xi-secret");
  });

  it("sends Basic opencode:<secret> by default, honouring a username override", async () => {
    const first = captureFetch({ status: 200 });
    await probeConnection(
      { url: "http://localhost:4096", templateId: "opencode" },
      { fetchFn: first.fetchFn, secret: "pw", now: () => 0 },
    );
    expect(first.calls[0]?.url).toBe("http://localhost:4096/api/info");
    expect(
      ((first.calls[0]?.init?.headers ?? {}) as Record<string, string>)
        .Authorization,
    ).toBe(`Basic ${btoa("opencode:pw")}`);

    const second = captureFetch({ status: 200 });
    await probeConnection(
      { url: "http://localhost:4096", templateId: "opencode" },
      { fetchFn: second.fetchFn, secret: "pw", username: "custom", now: () => 0 },
    );
    expect(
      ((second.calls[0]?.init?.headers ?? {}) as Record<string, string>)
        .Authorization,
    ).toBe(`Basic ${btoa("custom:pw")}`);
  });

  it("probes MCP templates with a real initialize handshake to the URL as-is", async () => {
    const { calls, fetchFn } = captureFetch({
      status: 200,
      text: async () =>
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            protocolVersion: "2025-03-26",
            capabilities: { tools: {} },
            serverInfo: { name: "test", version: "1" },
          },
        }),
    });
    const result = await probeConnection(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      { fetchFn, now: () => 0 },
    );
    expect(result).toEqual({ reachable: true, status: 200, latencyMs: 0 });
    expect(calls[0]?.url).toBe("https://mcp.context7.com/mcp");
    expect(calls[0]?.init?.method).toBe("POST");
    const headers = (calls[0]?.init?.headers ?? {}) as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers.Accept).toBe("application/json, text/event-stream");
    const body = JSON.parse(String(calls[0]?.init?.body)) as {
      jsonrpc: string;
      method: string;
      params: { protocolVersion: string };
    };
    expect(body.jsonrpc).toBe("2.0");
    expect(body.method).toBe("initialize");
    expect(body.params.protocolVersion).toBe("2025-03-26");
    expect(calls[1]?.init?.method).toBe("POST");
    const notif = JSON.parse(String(calls[1]?.init?.body)) as {
      method: string;
      id?: unknown;
    };
    expect(notif.method).toBe("notifications/initialized");
    expect("id" in notif).toBe(false);
  });

  it("probes GitHub MCP with Bearer auth + session header through netFetch", async () => {
    const seen: NetFetchArgs[] = [];
    const result = await probeConnection(
      { url: "https://api.githubcopilot.com/mcp/", templateId: "github-mcp" },
      {
        secret: "ghp_pat",
        now: () => 0,
        netFetchFn: async (args): Promise<NetFetchResult> => {
          seen.push(args);
          const req = JSON.parse(args.body ?? "{}") as {
            id?: number;
            method?: string;
          };
          if (req.method === "initialize") {
            return {
              status: 200,
              bodyText: JSON.stringify({
                jsonrpc: "2.0",
                id: req.id,
                result: { protocolVersion: "2025-03-26" },
              }),
              headers: {
                "content-type": "application/json",
                "mcp-session-id": "gh-sess",
              },
            };
          }
          return { status: 202, bodyText: "", headers: {} };
        },
      },
    );
    expect(result).toEqual({ reachable: true, status: 200, latencyMs: 0 });
    expect(seen[0]?.url).toBe("https://api.githubcopilot.com/mcp/");
    expect(seen[0]?.headers?.Authorization).toBe("Bearer ghp_pat");
    expect(seen[1]?.headers?.["Mcp-Session-Id"]).toBe("gh-sess");
  });

  it("classifies MCP probe auth failures, handshake failures, and stdio results", async () => {
    const denied = await probeConnection(
      { url: "https://api.githubcopilot.com/mcp/", templateId: "github-mcp" },
      {
        secret: "bad",
        now: () => 0,
        netFetchFn: async () => ({ status: 401, bodyText: "" }),
      },
    );
    expect(denied).toEqual({
      reachable: true,
      status: 401,
      latencyMs: 0,
    });

    const badHandshake = await probeConnection(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      {
        now: () => 0,
        netFetchFn: async () => ({
          status: 200,
          bodyText: "<html>not mcp</html>",
        }),
      },
    );
    expect(badHandshake.reachable).toBe(false);
    if (!badHandshake.reachable) {
      expect(badHandshake.reason).toBe("network");
      expect(badHandshake.detail).toContain("handshake failed");
      expect(probeSummary(badHandshake)).toContain("handshake failed");
    }

    const stdioOk = await probeConnection(
      {
        url: "stdio://npx -y @modelcontextprotocol/server-everything",
        templateId: "mcp-stdio",
      },
      {
        now: () => 0,
        stdioToolsFn: async (args) => {
          expect(args.command).toBe(
            "npx -y @modelcontextprotocol/server-everything",
          );
          return { ok: true, tools: [] };
        },
      },
    );
    expect(stdioOk).toEqual({ reachable: true, status: 200, latencyMs: 0 });

    const stdioFail = await probeConnection(
      { url: "stdio://npx -y nope", templateId: "mcp-stdio" },
      {
        now: () => 0,
        stdioToolsFn: async () => ({
          ok: false,
          error: "couldn't start \"npx\" — command not found on this device.",
        }),
      },
    );
    expect(stdioFail.reachable).toBe(false);
    if (!stdioFail.reachable) {
      expect(stdioFail.detail).toContain("command not found");
    }
  });

  it("preserves legacy behaviour with no template: plain GET to the URL, no headers", async () => {
    const { calls, fetchFn } = captureFetch({ status: 200 });
    await probeConnection(
      { url: "http://localhost:11434/api/tags" },
      { fetchFn, secret: "ignored", now: () => 0 },
    );
    expect(calls[0]?.url).toBe("http://localhost:11434/api/tags");
    expect(calls[0]?.init?.method).toBe("GET");
    expect(calls[0]?.init?.headers).toBeUndefined();
  });

  it("routes through netFetchFn when injected (desktop proxy path)", async () => {
    const seen: NetFetchArgs[] = [];
    const result = await probeConnection(
      { url: "https://api.openai.com/v1", templateId: "openai" },
      {
        secret: "sk-x",
        now: () => 0,
        netFetchFn: async (args) => {
          seen.push(args);
          return { status: 401, bodyText: "" };
        },
      },
    );
    expect(result).toEqual({ reachable: true, status: 401, latencyMs: 0 });
    expect(seen[0]?.url).toBe("https://api.openai.com/v1/models");
    expect(seen[0]?.headers?.Authorization).toBe("Bearer sk-x");
  });

  it("classifies proxy timeout/network errors honestly", async () => {
    const timedOut = await probeConnection(
      { url: "http://localhost:11434", templateId: "ollama" },
      {
        now: () => 0,
        netFetchFn: async () => {
          throw new Error("net:timeout");
        },
      },
    );
    expect(timedOut).toEqual({ reachable: false, reason: "timeout", latencyMs: 0 });
    const failed = await probeConnection(
      { url: "http://localhost:11434", templateId: "ollama" },
      {
        now: () => 0,
        netFetchFn: async () => {
          throw new Error("net:network");
        },
      },
    );
    expect(failed).toEqual({ reachable: false, reason: "network", latencyMs: 0 });
  });
});

describe("probeSummary", () => {
  it("renders honest statuses", () => {
    expect(
      probeSummary({ reachable: true, status: 200, latencyMs: 12 }),
    ).toContain("HTTP 200");
    expect(
      probeSummary({ reachable: true, status: 401, latencyMs: 12 }),
    ).toContain("auth rejected");
    expect(
      probeSummary({ reachable: true, status: 404, latencyMs: 12 }),
    ).toContain("HTTP 404");
    expect(
      probeSummary({ reachable: false, reason: "timeout", latencyMs: 6000 }),
    ).toContain("timed out");
    expect(
      probeSummary({ reachable: false, reason: "network", latencyMs: 5 }),
    ).toContain("Couldn't reach");
    expect(
      probeSummary({
        reachable: false,
        reason: "network",
        latencyMs: 5,
        detail: "handshake failed — the server didn't return MCP JSON-RPC.",
      }),
    ).toBe("handshake failed — the server didn't return MCP JSON-RPC.");
    expect(
      probeSummary({
        reachable: true,
        status: 200,
        latencyMs: 5,
        detail: "custom detail",
      }),
    ).toBe("custom detail");
  });
});

describe("fetchModels", () => {
  it("parses the Ollama /api/tags shape", async () => {
    const { calls, fetchFn } = captureFetch({
      status: 200,
      text: async () =>
        JSON.stringify({
          models: [{ name: "qwen3:8b" }, { name: "llama3.2" }, { name: "qwen3:8b" }],
        }),
    });
    const result = await fetchModels(
      { url: "http://localhost:11434", templateId: "ollama" },
      { fetchFn, now: () => 0 },
    );
    expect(result).toEqual({ ok: true, models: ["qwen3:8b", "llama3.2"] });
    expect(calls[0]?.url).toBe("http://localhost:11434/api/tags");
  });

  it("parses the OpenAI-compat /v1/models shape (and sends auth)", async () => {
    const { calls, fetchFn } = captureFetch({
      status: 200,
      text: async () =>
        JSON.stringify({ data: [{ id: "gpt-a" }, { id: "gpt-b" }] }),
    });
    const result = await fetchModels(
      { url: "https://api.openai.com/v1", templateId: "openai" },
      { fetchFn, secret: "sk-x", now: () => 0 },
    );
    expect(result).toEqual({ ok: true, models: ["gpt-a", "gpt-b"] });
    const headers = (calls[0]?.init?.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk-x");
  });

  it("parses Anthropic's data[].id shape", async () => {
    const { fetchFn } = captureFetch({
      status: 200,
      text: async () => JSON.stringify({ data: [{ id: "claude-x" }] }),
    });
    const result = await fetchModels(
      { url: "https://api.anthropic.com/v1", templateId: "anthropic" },
      { fetchFn, secret: "sk-ant", now: () => 0 },
    );
    expect(result).toEqual({ ok: true, models: ["claude-x"] });
  });

  it("classifies 401 as auth rejected, network failures, and bad shapes", async () => {
    const unauthorized = captureFetch({ status: 401, text: async () => "{}" });
    const r401 = await fetchModels(
      { url: "https://api.openai.com/v1", templateId: "openai" },
      { fetchFn: unauthorized.fetchFn, secret: "bad", now: () => 0 },
    );
    expect(r401.ok).toBe(false);
    if (!r401.ok) expect(r401.error).toContain("auth rejected");

    const rNetwork = await fetchModels(
      { url: "http://localhost:11434", templateId: "ollama" },
      {
        now: () => 0,
        fetchFn: async () => {
          throw new TypeError("Failed to fetch");
        },
      },
    );
    expect(rNetwork.ok).toBe(false);
    if (!rNetwork.ok) expect(rNetwork.error).toContain("network");

    const badShape = captureFetch({
      status: 200,
      text: async () => "<html>not json</html>",
    });
    const rBad = await fetchModels(
      { url: "http://localhost:11434", templateId: "ollama" },
      { fetchFn: badShape.fetchFn, now: () => 0 },
    );
    expect(rBad.ok).toBe(false);
    if (!rBad.ok) expect(rBad.error).toContain("bad shape");
  });

  it("parses top-level array catalog shapes (id/name/bare strings)", async () => {
    const { calls, fetchFn } = captureFetch({
      status: 200,
      text: async () =>
        JSON.stringify([
          { id: "openai/gpt-4o", name: "GPT-4o" },
          { name: "meta/llama-3.1" },
          { id: " " },
          "bare/model",
          { id: "openai/gpt-4o" },
        ]),
    });
    const result = await fetchModels(
      { url: "https://catalog.example.test" },
      { fetchFn, template: null, modelsPath: "/catalog/models", now: () => 0 },
    );
    expect(result).toEqual({
      ok: true,
      models: ["openai/gpt-4o", "meta/llama-3.1", "bare/model"],
    });
    expect(calls[0]?.url).toBe("https://catalog.example.test/catalog/models");
    const headers = (calls[0]?.init?.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(parseModelList(JSON.stringify([{ id: "a" }, { name: "b" }]))).toEqual([
      "a",
      "b",
    ]);
    expect(
      parseModelList(
        JSON.stringify({
          success: true,
          result: [
            { name: "@cf/meta/llama-3.1-8b-instruct", id: "uuid" },
            { id: "fallback-id" },
          ],
        }),
      ),
    ).toEqual(["@cf/meta/llama-3.1-8b-instruct", "fallback-id"]);
  });

  it("works through netFetchFn and rejects templates without a models path", async () => {
    const viaProxy = await fetchModels(
      { url: "http://localhost:1234/v1", templateId: "lm-studio" },
      {
        now: () => 0,
        netFetchFn: async (args) => {
          expect(args.url).toBe("http://localhost:1234/v1/models");
          return {
            status: 200,
            bodyText: JSON.stringify({ data: [{ id: "local-1" }] }),
          };
        },
      },
    );
    expect(viaProxy).toEqual({ ok: true, models: ["local-1"] });

    const noPath = await fetchModels(
      { url: "http://localhost:4096", templateId: "opencode" },
      { now: () => 0, fetchFn: captureFetch({ status: 200 }).fetchFn },
    );
    expect(noPath.ok).toBe(false);
    expect(templateById("opencode")?.modelsPath).toBeUndefined();
  });
});

describe("connection on/off switch", () => {
  it("round-trips enabled=false, defaults to on, and never exports the flag", () => {
    const off = addConnection([], {
      name: "Paused",
      kind: "llm",
      url: "https://paused.example/v1",
      enabled: false,
    });
    expect(off.ok).toBe(true);
    if (!off.ok) return;
    expect(off.connection.enabled).toBe(false);
    expect(isConnectionEnabled(off.connection)).toBe(false);
    const store = fakeStorage();
    saveConnections(off.connections, store);
    const loaded = loadConnections(store);
    expect(loaded[0]?.enabled).toBe(false);
    expect(connectionToBridgeExport(loaded[0]!) as Record<string, unknown>)
      .not.toHaveProperty("enabled");

    const on = addConnection([], {
      name: "Active",
      kind: "llm",
      url: "https://active.example/v1",
    });
    expect(on.ok).toBe(true);
    if (!on.ok) return;
    expect(on.connection.enabled).toBeUndefined();
    expect(isConnectionEnabled(on.connection)).toBe(true);
  });
});

describe("connection agentHandle", () => {
  it("stores a validated lowercase short name and rejects invalid ones", () => {
    const ok = addConnection([], {
      name: "OpenRouter",
      kind: "llm",
      url: "https://openrouter.ai/api/v1",
      agentHandle: "  OR  ",
    });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.connection.agentHandle).toBe("or");
    const store = fakeStorage();
    saveConnections(ok.connections, store);
    expect(loadConnections(store)[0]?.agentHandle).toBe("or");
    expect(
      validateConnection({
        name: "Bad",
        kind: "llm",
        url: "https://x.example/v1",
        agentHandle: "not a handle",
      }).ok,
    ).toBe(false);
  });
});

describe("connection shared flag", () => {
  it("stores shared: true, round-trips it, and omits it from the bridge export", () => {
    const ok = addConnection([], {
      name: "Gemini",
      kind: "llm",
      url: "https://gemini.example/v1",
      shared: true,
    });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.connection.shared).toBe(true);
    const store = fakeStorage();
    saveConnections(ok.connections, store);
    const loaded = loadConnections(store);
    expect(loaded[0]?.shared).toBe(true);
    expect(
      connectionToBridgeExport(loaded[0]!) as Record<string, unknown>,
    ).not.toHaveProperty("shared");
  });

  it("defaults shared off and omits false", () => {
    const absent = validateConnection({
      name: "Plain",
      kind: "llm",
      url: "https://plain.example/v1",
    });
    expect(absent.ok).toBe(true);
    if (!absent.ok) return;
    expect(absent.value).not.toHaveProperty("shared");

    const off = validateConnection({
      name: "Off",
      kind: "llm",
      url: "https://off.example/v1",
      shared: false,
    });
    expect(off.ok).toBe(true);
    if (!off.ok) return;
    expect(off.value).not.toHaveProperty("shared");
  });

  it("rejects a non-boolean shared flag", () => {
    expect(
      validateConnection({
        name: "Bad",
        kind: "llm",
        url: "https://bad.example/v1",
        shared: "yes" as unknown as boolean,
      }),
    ).toEqual({ ok: false, error: "Shared flag is invalid." });
  });

  it("drops an invalid stored shared value instead of the whole entry", () => {
    const store = fakeStorage({
      "crew.connections.v1": JSON.stringify([
        {
          id: "conn-1",
          name: "Kept",
          kind: "llm",
          url: "https://kept.example/v1",
          shared: "nope",
        },
      ]),
    });
    const loaded = loadConnections(store);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.shared).toBeUndefined();
  });
});

describe("connection publicSpeech flag", () => {
  it("round-trips publicSpeech: true and omits it from the bridge export", () => {
    const added = addConnection([], {
      ...baseInput,
      kind: "llm",
      templateId: "ollama",
      publicSpeech: true,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.connection.publicSpeech).toBe(true);
    expect(connectionToBridgeExport(added.connection)).not.toHaveProperty(
      "publicSpeech",
    );
    const loaded = loadConnections(
      fakeStorage({ "crew.connections.v1": JSON.stringify(added.connections) }),
    );
    expect(loaded[0]?.publicSpeech).toBe(true);
  });

  it("defaults publicSpeech off, omits false, and rejects non-boolean", () => {
    const absent = validateConnection({ ...baseInput, kind: "llm" });
    expect(absent.ok).toBe(true);
    if (absent.ok) expect(absent.value).not.toHaveProperty("publicSpeech");
    const off = validateConnection({
      ...baseInput,
      kind: "llm",
      publicSpeech: false,
    });
    expect(off.ok).toBe(true);
    if (off.ok) expect(off.value).not.toHaveProperty("publicSpeech");
    expect(
      validateConnection({
        ...baseInput,
        kind: "llm",
        publicSpeech: "yes" as unknown as boolean,
      }).ok,
    ).toBe(false);
  });
});

describe("fetchModelOptions", () => {
  it("classifies free/paid from OpenRouter pricing and :free ids", async () => {
    const { fetchFn } = captureFetch({
      status: 200,
      text: async () =>
        JSON.stringify({
          data: [
            { id: "openai/gpt-4o", pricing: { prompt: "0", completion: "0" } },
            { id: "meta/llama:free", pricing: { prompt: "0", completion: "0" } },
            { id: "anthropic/claude", pricing: { prompt: "0.1", completion: "0.2" } },
          ],
        }),
    });
    const result = await fetchModelOptions(
      { url: "https://openrouter.ai/api/v1", templateId: "openrouter" },
      { fetchFn, now: () => 0 },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.models).toEqual([
      { id: "openai/gpt-4o", free: "free" },
      { id: "meta/llama:free", free: "free" },
      { id: "anthropic/claude", free: "paid" },
    ]);
  });

  it("reads ElevenLabs voice ids from { voices: [...] }", async () => {
    const body = JSON.stringify({
      voices: [
        { voice_id: "voice-1", name: "Rachel" },
        { voice_id: " voice-2 " },
      ],
    });
    expect(parseModelList(body)).toEqual(["voice-1", "voice-2"]);
    const { fetchFn } = captureFetch({
      status: 200,
      text: async () => body,
    });
    const result = await fetchModels(
      { url: "https://api.elevenlabs.io", templateId: "elevenlabs" },
      { fetchFn, secret: "xi-secret", now: () => 0 },
    );
    expect(result).toEqual({ ok: true, models: ["voice-1", "voice-2"] });
    const voices = await fetchVoiceOptions(
      { url: "https://api.elevenlabs.io", templateId: "elevenlabs" },
      { fetchFn, secret: "xi-secret", now: () => 0 },
    );
    expect(voices).toEqual({
      ok: true,
      voices: [
        { id: "voice-1", name: "Rachel" },
        { id: "voice-2", name: "voice-2" },
      ],
    });
  });

  it("marks Cloudflare models free unless on the paid-only list", async () => {
    const { fetchFn } = captureFetch({
      status: 200,
      text: async () =>
        JSON.stringify({
          success: true,
          result: [
            { name: "@cf/meta/llama-3.1-8b-instruct" },
            { name: "@cf/zai-org/glm-5.2" },
          ],
        }),
    });
    const result = await fetchModelOptions(
      { url: "https://api.cloudflare.com/client/v4/accounts/x", templateId: "cloudflare-ai" },
      { fetchFn, secret: "tok", now: () => 0 },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.models).toEqual([
      { id: "@cf/meta/llama-3.1-8b-instruct", free: "free" },
      { id: "@cf/zai-org/glm-5.2", free: "paid" },
    ]);
  });
});

describe("joinUrlPath query preservation", () => {
  it("keeps base query parameters when appending a path", () => {
    expect(
      joinUrlPath("https://api.example.com/v1?api-version=2024-10-21", "/v1/models"),
    ).toBe("https://api.example.com/v1/models?api-version=2024-10-21");
    expect(joinUrlPath("https://api.example.com/v1?api-version=1", "")).toBe(
      "https://api.example.com/v1?api-version=1",
    );
  });
});

describe("connection agentName", () => {
  it("trims a custom AI agent name, omits empty, and rejects invalid values", () => {
    const ok = validateConnection({
      ...baseInput,
      kind: "llm",
      agentName: "  Crowly  ",
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.agentName).toBe("Crowly");

    const empty = validateConnection({
      ...baseInput,
      kind: "llm",
      agentName: "   ",
    });
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.value).not.toHaveProperty("agentName");

    expect(
      validateConnection({
        ...baseInput,
        kind: "llm",
        agentName: "x".repeat(61),
      }),
    ).toEqual({ ok: false, error: "AI agent name is too long (max 60)." });

    for (const bad of ["Line\nBreak", "Tab\tName", "Null\u0000Byte", "Bell\u0007"]) {
      const res = validateConnection({
        ...baseInput,
        kind: "llm",
        agentName: bad,
      });
      expect(res).toEqual({
        ok: false,
        error: "AI agent name can't contain newlines or control characters.",
      });
    }

    expect(
      validateConnection({
        ...baseInput,
        kind: "llm",
        agentName: 42 as unknown as string,
      }),
    ).toEqual({ ok: false, error: "AI agent name is invalid." });
  });

  it("round-trips agentName through storage and drops invalid stored values fail-soft", () => {
    const added = addConnection([], {
      name: "Ollama PC",
      kind: "llm",
      url: "http://localhost:11434",
      agentName: "  Crowly  ",
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.connection.agentName).toBe("Crowly");
    const store = fakeStorage();
    saveConnections(added.connections, store);
    expect(loadConnections(store)[0]?.agentName).toBe("Crowly");
    expect(connectionToBridgeExport(added.connection)).not.toHaveProperty(
      "agentName",
    );

    for (const badAgentName of ["Bad\nName", "x".repeat(61), 99]) {
      const badStore = fakeStorage({
        "crew.connections.v1": JSON.stringify([
          {
            id: "conn-1",
            name: "Kept",
            kind: "llm",
            url: "https://kept.example/v1",
            agentName: badAgentName,
          },
        ]),
      });
      const loaded = loadConnections(badStore);
      expect(loaded).toHaveLength(1);
      expect(loaded[0]?.name).toBe("Kept");
      expect(loaded[0]?.agentName).toBeUndefined();
    }
  });

  it("rejects duplicate agent display names case-insensitively on add/update", () => {
    const first = addConnection([], {
      name: "Endpoint A",
      kind: "llm",
      url: "https://a.example/v1",
      agentName: "Crowly",
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const dupeAgent = addConnection(first.connections, {
      name: "Endpoint B",
      kind: "llm",
      url: "https://b.example/v1",
      agentName: " crowly ",
    });
    expect(dupeAgent).toEqual({
      ok: false,
      error: "Another connection already uses that AI agent name.",
    });

    const collidesWithName = addConnection(first.connections, {
      name: "Different Endpoint",
      kind: "llm",
      url: "https://c.example/v1",
      agentName: "Endpoint A",
    });
    expect(collidesWithName).toEqual({
      ok: false,
      error: "Another connection already uses that AI agent name.",
    });

    const plain = addConnection(first.connections, {
      name: "Plain Agent",
      kind: "llm",
      url: "https://plain.example/v1",
    });
    expect(plain.ok).toBe(true);
    if (!plain.ok) return;

    const fallbackCollides = addConnection(plain.connections, {
      name: "Another",
      kind: "llm",
      url: "https://another.example/v1",
      agentName: "plain agent",
    });
    expect(fallbackCollides).toEqual({
      ok: false,
      error: "Another connection already uses that AI agent name.",
    });

    // Updating self without changing its agent name is allowed.
    const selfUpdate = updateConnection(
      plain.connections,
      plain.connection.id,
      {
        name: "Plain Agent",
        kind: "llm",
        url: "https://plain.example/v1",
        note: "still mine",
      },
    );
    expect(selfUpdate.ok).toBe(true);

    const collideOnUpdate = updateConnection(
      plain.connections,
      plain.connection.id,
      {
        name: "Plain Agent",
        kind: "llm",
        url: "https://plain.example/v1",
        agentName: "Crowly",
      },
    );
    expect(collideOnUpdate).toEqual({
      ok: false,
      error: "Another connection already uses that AI agent name.",
    });

    // Existing kind+url+name duplicate detection still takes precedence.
    const exactDupe = addConnection(first.connections, {
      name: "endpoint a",
      kind: "llm",
      url: "https://a.example/v1",
    });
    expect(exactDupe).toEqual({
      ok: false,
      error: "That connection already exists.",
    });
  });
});

describe("MCP remote-job sharing gate", () => {
  const mcp = (id: string, extra: Record<string, unknown> = {}) =>
    ({
      id,
      name: id,
      kind: "mcp" as const,
      url: "https://mcp.example/" + id,
      templateId: "mcp-generic",
      ...extra,
    });
  const llm = {
    id: "llm",
    name: "LLM",
    kind: "llm" as const,
    url: "https://llm.example/v1",
    templateId: "openai",
  };

  it("gives remote jobs no MCP tools unless the connection is explicitly allowed", () => {
    const all = [
      mcp("private"),
      mcp("shared-local-only", { allowRemoteTools: false }),
      mcp("room-allowed", { allowRemoteTools: true }),
      mcp("disabled-allowed", { allowRemoteTools: true, enabled: false }),
      llm,
    ];
    expect(mcpConnectionsForJob(all, false, "crew").map((c) => c.id)).toEqual([
      "room-allowed",
    ]);
  });

  it("keeps a server linked to one crew away from other crews' jobs", () => {
    const all = [
      mcp("here", { allowRemoteTools: true, crewId: "crew" }),
      mcp("elsewhere", { allowRemoteTools: true, crewId: "other" }),
      mcp("unlinked", { allowRemoteTools: true }),
    ];
    expect(mcpConnectionsForJob(all, false, "crew").map((c) => c.id)).toEqual([
      "here",
      "unlinked",
    ]);
    // The owner's own jobs still get every enabled server.
    expect(mcpConnectionsForJob(all, true, "crew")).toHaveLength(3);
  });

  it("gives local owner jobs all enabled MCP tools and ignores non-MCP", () => {
    const all = [
      mcp("private"),
      mcp("room-allowed", { allowRemoteTools: true }),
      mcp("off", { enabled: false }),
      llm,
    ];
    expect(mcpConnectionsForJob(all, true, "crew").map((c) => c.id)).toEqual([
      "private",
      "room-allowed",
    ]);
  });

  it("keeps 'ask before tools', leaves older servers as they were, and asks when damaged", () => {
    const stored = (askBeforeTools?: unknown) =>
      loadConnections(
        fakeStorage({
          "crew.connections.v1": JSON.stringify([
            { id: "m", name: "M", kind: "mcp", url: "http://a.test/mcp", askBeforeTools },
          ]),
        }),
      )[0]?.askBeforeTools;
    expect(stored(true)).toBe(true);
    expect(stored("yes")).toBe(true);
    expect(stored(false)).toBeUndefined();
    expect(stored()).toBeUndefined();
  });

  it("stores allowRemoteTools only when true and tolerates invalid stored values", () => {
    const absent = validateConnection({
      name: "Plain MCP",
      kind: "mcp",
      url: "https://mcp.example/plain",
      templateId: "mcp-generic",
    });
    expect(absent.ok).toBe(true);
    if (absent.ok) expect(absent.value).not.toHaveProperty("allowRemoteTools");

    const added = addConnection([], {
      name: "Room MCP",
      kind: "mcp",
      url: "https://mcp.example/room",
      templateId: "mcp-generic",
      allowRemoteTools: true,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.connection.allowRemoteTools).toBe(true);
    expect(connectionToBridgeExport(added.connection)).not.toHaveProperty(
      "allowRemoteTools",
    );
    const storeOn = fakeStorage();
    saveConnections(added.connections, storeOn);
    expect(loadConnections(storeOn)[0]?.allowRemoteTools).toBe(true);

    expect(
      validateConnection({
        name: "Bad MCP",
        kind: "mcp",
        url: "https://mcp.example/bad",
        templateId: "mcp-generic",
        allowRemoteTools: "yes" as unknown as boolean,
      }),
    ).toEqual({ ok: false, error: "Remote MCP sharing flag is invalid." });

    const store = fakeStorage({
      "crew.connections.v1": JSON.stringify([
        {
          id: "conn-mcp",
          name: "Kept MCP",
          kind: "mcp",
          url: "https://mcp.example/kept",
          allowRemoteTools: "nope",
        },
      ]),
    });
    const loaded = loadConnections(store);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.allowRemoteTools).toBeUndefined();
  });
});
