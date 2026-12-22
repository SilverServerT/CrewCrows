import { describe, expect, it } from "vitest";
import { version as CREW_VERSION } from "../../package.json";
import type { NetFetchArgs, NetFetchResult } from "./connections";
import {
  callMcpTool,
  extractToolCallText,
  listMcpTools,
  mcpHandshake,
  parseMcpResponse,
  parseSseMessages,
  parseToolsListResult,
} from "./mcp";

function parseReq(args: NetFetchArgs): {
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
} {
  try {
    return JSON.parse(args.body ?? "{}") as {
      id?: number | string;
      method?: string;
      params?: Record<string, unknown>;
    };
  } catch {
    return {};
  }
}

function resultBody(id: number | string, result: unknown): string {
  return JSON.stringify({ jsonrpc: "2.0", id, result });
}

function errorBody(
  id: number | string,
  code: number,
  message: string,
): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    error: { code, message },
  });
}

type FakeServerOptions = {
  toolsPages?: Array<{ tools: unknown[]; nextCursor?: string }>;
  notifyStatus?: number;
  initStatus?: number;
  initBody?: string;
  initError?: { code: number; message: string };
  sessionId?: string;
  useSse?: boolean;
  callResult?: unknown;
  callError?: { code: number; message: string };
  listError?: { code: number; message: string };
};

function fakeMcpServer(opts: FakeServerOptions = {}) {
  const calls: NetFetchArgs[] = [];
  const netFetchFn = async (args: NetFetchArgs): Promise<NetFetchResult> => {
    calls.push(args);
    const req = parseReq(args);
    if (req.method === "initialize") {
      if (opts.initStatus && opts.initStatus !== 200) {
        return { status: opts.initStatus, bodyText: "", headers: {} };
      }
      if (opts.initBody !== undefined) {
        return {
          status: 200,
          bodyText: opts.initBody,
          headers: { "content-type": "text/html" },
        };
      }
      if (opts.initError) {
        return {
          status: 200,
          bodyText: errorBody(
            req.id ?? 0,
            opts.initError.code,
            opts.initError.message,
          ),
          headers: { "content-type": "application/json" },
        };
      }
      return {
        status: 200,
        bodyText: resultBody(req.id ?? 0, {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "fake", version: "1.0.0" },
        }),
        headers: {
          "content-type": "application/json",
          ...(opts.sessionId ? { "mcp-session-id": opts.sessionId } : {}),
        },
      };
    }
    if (req.method === "notifications/initialized") {
      return { status: opts.notifyStatus ?? 202, bodyText: "", headers: {} };
    }
    if (req.method === "tools/list") {
      if (opts.listError) {
        return {
          status: 200,
          bodyText: errorBody(
            req.id ?? 0,
            opts.listError.code,
            opts.listError.message,
          ),
          headers: { "content-type": "application/json" },
        };
      }
      const cursor =
        typeof req.params?.cursor === "string" ? req.params.cursor : undefined;
      const index = cursor ? Number(cursor.replace(/^p/, "")) : 0;
      const page = opts.toolsPages?.[index] ?? { tools: [] };
      const payload = resultBody(req.id ?? 0, {
        tools: page.tools,
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      });
      if (opts.useSse) {
        return {
          status: 200,
          bodyText: `event: message\ndata: ${payload}\n\n`,
          headers: { "content-type": "text/event-stream" },
        };
      }
      return {
        status: 200,
        bodyText: payload,
        headers: { "content-type": "application/json" },
      };
    }
    if (req.method === "tools/call") {
      if (opts.callError) {
        return {
          status: 200,
          bodyText: errorBody(
            req.id ?? 0,
            opts.callError.code,
            opts.callError.message,
          ),
          headers: { "content-type": "application/json" },
        };
      }
      return {
        status: 200,
        bodyText: resultBody(
          req.id ?? 0,
          opts.callResult ?? { content: [{ type: "text", text: "ok" }] },
        ),
        headers: { "content-type": "application/json" },
      };
    }
    return { status: 404, bodyText: "not found", headers: {} };
  };
  return { calls, netFetchFn };
}

describe("MCP response parsing", () => {
  it("parses plain JSON responses and matches the request id", () => {
    const parsed = parseMcpResponse(
      resultBody(2, { ok: true }),
      "application/json",
      2,
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.message.result).toEqual({ ok: true });
  });

  it("parses SSE events (comments, multiple events, CRLF, multi-line data)", () => {
    const messages = parseSseMessages(
      `: keepalive\r\nevent: message\r\ndata: {"a":1}\r\n\r\ndata: {"b":2}\r\n\r\n`,
    );
    expect(messages).toEqual([{ a: 1 }, { b: 2 }]);

    const body = [
      ": ping",
      "event: message",
      'data: {"jsonrpc":"2.0","method":"notifications/message","params":{}}',
      "",
      "event: message",
      "data: {",
      'data: "jsonrpc":"2.0","id":7,',
      'data: "result":{"tools":[]}',
      "data: }",
      "",
    ].join("\n");
    const parsed = parseMcpResponse(body, "text/event-stream", 7);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.message.result).toEqual({ tools: [] });
  });

  it("handles plain JSON batches and server error objects honestly", () => {
    const batch = JSON.stringify([
      { jsonrpc: "2.0", id: 1, result: { a: 1 } },
      { jsonrpc: "2.0", id: 2, result: { b: 2 } },
    ]);
    const parsedBatch = parseMcpResponse(batch, "application/json", 2);
    expect(parsedBatch.ok).toBe(true);
    if (parsedBatch.ok) expect(parsedBatch.message.result).toEqual({ b: 2 });

    const rpcErr = parseMcpResponse(
      errorBody(1, -32601, "Method not found"),
      "application/json",
      1,
    );
    expect(rpcErr.ok).toBe(false);
    if (!rpcErr.ok) {
      expect(rpcErr.kind).toBe("rpc-error");
      expect(rpcErr.rpcMessage).toBe("Method not found (code -32601)");
      expect(rpcErr.error).toContain("Method not found");
    }
  });

  it("reports bad responses for HTML, mismatched ids, and empty bodies", () => {
    const html = parseMcpResponse("<html>nope</html>", "text/html", 1);
    expect(html.ok).toBe(false);
    if (!html.ok) expect(html.kind).toBe("bad-response");

    const mismatch = parseMcpResponse(
      resultBody(9, { ok: true }),
      "application/json",
      1,
    );
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.kind).toBe("bad-response");

    const empty = parseMcpResponse("", "application/json", 1);
    expect(empty.ok).toBe(false);
  });

  it("sanitizes tools/list results and each tool's shape", () => {
    const parsed = parseToolsListResult({
      tools: [
        {
          name: " search ",
          description: " Find things ",
          inputSchema: { type: "object" },
        },
        { name: "search", description: "dupe" },
        { name: "", description: "ignored" },
        { description: "no name" },
      ],
      nextCursor: " p2 ",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.tools).toEqual([
      {
        name: "search",
        description: "Find things",
        inputSchema: { type: "object" },
      },
    ]);
    expect(parsed.nextCursor).toBe("p2");

    expect(parseToolsListResult({ nope: true }).ok).toBe(false);
    expect(parseToolsListResult(null).ok).toBe(false);
  });

  it("extracts text content from tools/call results", () => {
    const texts = extractToolCallText({
      content: [
        { type: "text", text: "first" },
        { type: "image", data: "..." },
        { type: "text", text: "second" },
      ],
    });
    expect(texts).toEqual({ ok: true, text: "first\nsecond" });

    const structured = extractToolCallText({
      content: [],
      structuredContent: { ok: true },
    });
    expect(structured.ok).toBe(true);
    if (structured.ok) expect(structured.text).toContain('"ok": true');

    const flagged = extractToolCallText({
      isError: true,
      content: [{ type: "text", text: "failed" }],
    });
    expect(flagged).toEqual({ ok: true, text: "failed", isError: true });

    expect(extractToolCallText("nope").ok).toBe(false);
  });
});

describe("listMcpTools (Streamable HTTP)", () => {
  it("handshakes, captures Mcp-Session-Id, and follows nextCursor over SSE", async () => {
    const server = fakeMcpServer({
      sessionId: "sess-123",
      useSse: true,
      toolsPages: [
        {
          tools: [
            { name: "echo", description: "Echo text" },
            { name: "echo", description: "duplicate dropped" },
          ],
          nextCursor: "p1",
        },
        {
          tools: [
            {
              name: "add",
              description: "Add numbers",
              inputSchema: { type: "object" },
            },
          ],
        },
      ],
    });
    const result = await listMcpTools(
      { url: "https://api.githubcopilot.com/mcp/", templateId: "github-mcp" },
      { netFetchFn: server.netFetchFn, secret: "ghp_pat" },
    );
    expect(result).toEqual({
      ok: true,
      tools: [
        { name: "echo", description: "Echo text" },
        {
          name: "add",
          description: "Add numbers",
          inputSchema: { type: "object" },
        },
      ],
    });
    expect(server.calls).toHaveLength(4);
    expect(server.calls.every((c) => c.method === "POST")).toBe(true);
    expect(server.calls.every((c) => c.url === "https://api.githubcopilot.com/mcp/")).toBe(true);

    // initialize
    const initReq = parseReq(server.calls[0]);
    expect(initReq.method).toBe("initialize");
    expect(initReq.params).toEqual({
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "crew-ai-crows", version: CREW_VERSION },
    });
    const initHeaders = server.calls[0].headers ?? {};
    expect(initHeaders["Content-Type"]).toBe("application/json");
    expect(initHeaders.Accept).toBe("application/json, text/event-stream");
    expect(initHeaders.Authorization).toBe("Bearer ghp_pat");
    expect(initHeaders["Mcp-Session-Id"]).toBeUndefined();

    // notifications/initialized: JSON-RPC notification, no id, session header
    const notifReq = parseReq(server.calls[1]);
    expect(notifReq.method).toBe("notifications/initialized");
    expect("id" in notifReq).toBe(false);
    const notifHeaders = server.calls[1].headers ?? {};
    expect(notifHeaders["Mcp-Session-Id"]).toBe("sess-123");
    expect(notifHeaders["MCP-Protocol-Version"]).toBe("2025-03-26");

    // tools/list page 1 + page 2 with cursor
    const list1 = parseReq(server.calls[2]);
    expect(list1.method).toBe("tools/list");
    expect(list1.params).toEqual({});
    const list2 = parseReq(server.calls[3]);
    expect(list2.method).toBe("tools/list");
    expect(list2.params).toEqual({ cursor: "p1" });
    expect((server.calls[2].headers ?? {})["Mcp-Session-Id"]).toBe("sess-123");
  });

  it("tolerates 204/empty initialized notification and omits auth with no secret", async () => {
    const server = fakeMcpServer({
      notifyStatus: 204,
      toolsPages: [{ tools: [{ name: "docs" }] }],
    });
    const result = await listMcpTools(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      { netFetchFn: server.netFetchFn },
    );
    expect(result).toEqual({ ok: true, tools: [{ name: "docs" }] });
    const headers = server.calls[0].headers ?? {};
    expect(headers.Authorization).toBeUndefined();
  });

  it("stops after 5 tools/list pages", async () => {
    const pages = Array.from({ length: 8 }, (_, i) => ({
      tools: [{ name: `t${i}` }],
      nextCursor: `p${i + 1}`,
    }));
    const server = fakeMcpServer({ toolsPages: pages });
    const result = await listMcpTools(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      { netFetchFn: server.netFetchFn },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.tools.map((t) => t.name)).toEqual([
      "t0",
      "t1",
      "t2",
      "t3",
      "t4",
    ]);
    expect(server.calls.filter((c) => parseReq(c).method === "tools/list")).toHaveLength(5);
  });

  it("maps auth rejection, handshake failures, server errors, timeout, and network", async () => {
    const denied = fakeMcpServer({ initStatus: 401 });
    const auth = await listMcpTools(
      { url: "https://api.githubcopilot.com/mcp/", templateId: "github-mcp" },
      { netFetchFn: denied.netFetchFn, secret: "bad" },
    );
    expect(auth.ok).toBe(false);
    if (!auth.ok) {
      expect(auth.kind).toBe("auth");
      expect(auth.status).toBe(401);
      expect(auth.error).toContain("auth rejected");
    }
    expect(denied.calls).toHaveLength(1);

    const handshakeErr = fakeMcpServer({
      initError: { code: -32601, message: "Method not found" },
    });
    const handshake = await listMcpTools(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      { netFetchFn: handshakeErr.netFetchFn },
    );
    expect(handshake.ok).toBe(false);
    if (!handshake.ok) {
      expect(handshake.kind).toBe("handshake");
      expect(handshake.error).toContain("handshake failed");
      expect(handshake.error).toContain("Method not found");
    }

    const badHtml = fakeMcpServer({
      initBody: "<html>not mcp</html>",
    });
    const bad = await listMcpTools(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      { netFetchFn: badHtml.netFetchFn },
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.kind).toBe("handshake");
      expect(bad.error).toContain("handshake failed");
    }

    const listErr = fakeMcpServer({
      listError: { code: -32603, message: "internal boom" },
    });
    const serverErr = await listMcpTools(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      { netFetchFn: listErr.netFetchFn },
    );
    expect(serverErr.ok).toBe(false);
    if (!serverErr.ok) {
      expect(serverErr.kind).toBe("server");
      expect(serverErr.error).toContain("server error");
      expect(serverErr.error).toContain("internal boom");
    }

    const timedOut = await listMcpTools(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      {
        timeoutMs: 20,
        netFetchFn: async () => {
          throw new Error("net:timeout");
        },
      },
    );
    expect(timedOut.ok).toBe(false);
    if (!timedOut.ok) {
      expect(timedOut.kind).toBe("timeout");
      expect(timedOut.error).toContain("timeout");
    }

    const hang = await listMcpTools(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      {
        timeoutMs: 15,
        netFetchFn: () => new Promise<NetFetchResult>(() => {}),
      },
    );
    expect(hang.ok).toBe(false);
    if (!hang.ok) expect(hang.kind).toBe("timeout");

    const offline = await listMcpTools(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      {
        netFetchFn: async () => {
          throw new Error("net:network");
        },
      },
    );
    expect(offline.ok).toBe(false);
    if (!offline.ok) {
      expect(offline.kind).toBe("network");
      expect(offline.error).toContain("network");
    }
  });

  it("supports the renderer fetch fallback (response headers + SSE/JSON)", async () => {
    const seen: RequestInit[] = [];
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      seen.push(init ?? {});
      const req = JSON.parse(String(init?.body ?? "{}")) as {
        id?: number;
        method?: string;
      };
      const headersFor = (extra: Record<string, string> = {}) => ({
        get: (name: string) => {
          const lower = name.toLowerCase();
          if (lower in extra) return extra[lower];
          if (lower === "content-type") return "application/json";
          if (lower === "mcp-session-id") return "fetch-sess";
          return null;
        },
      });
      if (req.method === "initialize") {
        return {
          status: 200,
          headers: headersFor(),
          text: async () =>
            resultBody(req.id ?? 0, {
              protocolVersion: "2025-03-26",
              capabilities: {},
              serverInfo: { name: "f", version: "1" },
            }),
        } as unknown as Response;
      }
      if (req.method === "notifications/initialized") {
        return {
          status: 202,
          headers: headersFor(),
          text: async () => "",
        } as unknown as Response;
      }
      return {
        status: 200,
        headers: headersFor(),
        text: async () =>
          resultBody(req.id ?? 0, {
            tools: [{ name: "fetch-tool", description: "via fetch" }],
          }),
      } as unknown as Response;
    }) as typeof fetch;
    const result = await listMcpTools(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      { fetchFn },
    );
    expect(result).toEqual({
      ok: true,
      tools: [{ name: "fetch-tool", description: "via fetch" }],
    });
    expect(seen).toHaveLength(3);
    expect(seen[0].credentials).toBe("omit");
    expect((seen[2].headers as Record<string, string>)["Mcp-Session-Id"]).toBe(
      "fetch-sess",
    );
  });

  it("mcpHandshake performs initialize + initialized only", async () => {
    const server = fakeMcpServer({ sessionId: "hand-1" });
    const result = await mcpHandshake(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      { netFetchFn: server.netFetchFn },
    );
    expect(result).toEqual({
      ok: true,
      protocolVersion: "2025-03-26",
      sessionId: "hand-1",
    });
    expect(server.calls).toHaveLength(2);
  });
});

describe("callMcpTool", () => {
  it("sends tools/call params and returns text content", async () => {
    const server = fakeMcpServer({
      callResult: {
        content: [
          { type: "text", text: "line one" },
          { type: "text", text: "line two" },
        ],
      },
    });
    const result = await callMcpTool(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      "search",
      { query: "mcp" },
      { netFetchFn: server.netFetchFn },
    );
    expect(result).toEqual({ ok: true, text: "line one\nline two" });
    const call = parseReq(server.calls[2]);
    expect(call.method).toBe("tools/call");
    expect(call.params).toEqual({ name: "search", arguments: { query: "mcp" } });
  });

  it("surfaces tool isError text and JSON-RPC errors", async () => {
    const flagged = fakeMcpServer({
      callResult: {
        isError: true,
        content: [{ type: "text", text: "tool failed" }],
      },
    });
    const result = await callMcpTool(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      "search",
      {},
      { netFetchFn: flagged.netFetchFn },
    );
    expect(result).toEqual({ ok: true, text: "tool failed", isError: true });

    const errServer = fakeMcpServer({
      callError: { code: -32602, message: "bad arguments" },
    });
    const errResult = await callMcpTool(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      "search",
      {},
      { netFetchFn: errServer.netFetchFn },
    );
    expect(errResult.ok).toBe(false);
    if (!errResult.ok) {
      expect(errResult.kind).toBe("server");
      expect(errResult.error).toContain("bad arguments");
    }

    const noName = await callMcpTool(
      { url: "https://mcp.context7.com/mcp", templateId: "context7" },
      "  ",
      {},
      { netFetchFn: errServer.netFetchFn },
    );
    expect(noName.ok).toBe(false);
  });

  it("dispatches stdio entries through the desktop IPC wrapper", async () => {
    const toolsCalls: unknown[] = [];
    const callCalls: unknown[] = [];
    const deps = {
      stdioToolsFn: async (args: { command: string; timeoutMs?: number }) => {
        toolsCalls.push(args);
        return {
          ok: true as const,
          tools: [
            { name: "echo", description: "Echo text" },
            { name: "", description: "dropped" },
          ],
        };
      },
      stdioCallFn: async (args: {
        command: string;
        name: string;
        arguments?: Record<string, unknown>;
        timeoutMs?: number;
      }) => {
        callCalls.push(args);
        return { ok: true as const, text: "echo:hi" };
      },
    };
    const listed = await listMcpTools(
      {
        url: "stdio://npx -y @modelcontextprotocol/server-everything",
        templateId: "mcp-stdio",
      },
      deps,
    );
    expect(listed).toEqual({
      ok: true,
      tools: [{ name: "echo", description: "Echo text" }],
    });
    expect(toolsCalls).toEqual([
      {
        command: "npx -y @modelcontextprotocol/server-everything",
        timeoutMs: 15000,
      },
    ]);

    const called = await callMcpTool(
      {
        url: "stdio://npx -y @modelcontextprotocol/server-everything",
        templateId: "mcp-stdio",
      },
      "echo",
      { text: "hi" },
      deps,
    );
    expect(called).toEqual({ ok: true, text: "echo:hi" });
    expect(callCalls).toEqual([
      {
        command: "npx -y @modelcontextprotocol/server-everything",
        name: "echo",
        arguments: { text: "hi" },
        timeoutMs: 15000,
      },
    ]);

    const handshake = await mcpHandshake(
      {
        url: "stdio://npx -y @modelcontextprotocol/server-everything",
        templateId: "mcp-stdio",
      },
      deps,
    );
    expect(handshake).toEqual({ ok: true, protocolVersion: "2025-03-26" });
    expect(toolsCalls).toHaveLength(2);
  });

  it("reports stdio errors honestly and requires the desktop bridge", async () => {
    const failed = await listMcpTools(
      { url: "stdio://npx -y foo", templateId: "mcp-stdio" },
      {
        stdioToolsFn: async () => ({
          ok: false as const,
          error: "timeout — no answer within 15s.",
        }),
      },
    );
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.kind).toBe("stdio");
      expect(failed.error).toContain("timeout");
    }

    const missingBridge = await listMcpTools({
      url: "stdio://npx -y foo",
      templateId: "mcp-stdio",
    });
    expect(missingBridge.ok).toBe(false);
    if (!missingBridge.ok) expect(missingBridge.error).toContain("desktop app");

    const badShape = await listMcpTools(
      { url: "stdio://npx -y foo", templateId: "mcp-stdio" },
      {
        stdioToolsFn: async () =>
          ({ ok: true as const, tools: "nope" }) as never,
      },
    );
    expect(badShape.ok).toBe(false);
  });
});
