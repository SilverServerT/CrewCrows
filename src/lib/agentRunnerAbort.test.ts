import { describe, expect, it, vi } from "vitest";
import { runAgentJobForConnection } from "./agentRunner";
import { collectAgentTools } from "./agentTools";
import { agentRequest } from "./agentTransport";
import type { ConnectionEntry } from "./connections";

const connection = (templateId: string, kind = "llm") =>
  ({
    id: "c1",
    name: "QA",
    kind,
    url: "http://127.0.0.1:1",
    templateId,
    model: "p/m",
    enabled: true,
  }) as ConnectionEntry;

/** A model that asks for one tool, then answers, in each adapter's words. */
const toolReply: Record<string, unknown> = {
  ollama: { message: { content: "", tool_calls: [{ function: { name: "t" } }] } },
  openai: {
    choices: [
      { message: { content: "", tool_calls: [{ id: "1", function: { name: "t", arguments: "{}" } }] } },
    ],
  },
  anthropic: { content: [{ type: "tool_use", id: "1", name: "t", input: {} }] },
};

const reply = (value: unknown) =>
  ({ status: 200, text: async () => JSON.stringify(value) }) as Response;

/** One tool server with the tool "t". */
const tools = (callTool: () => Promise<string>) => ({
  mcpConnections: [
    { connection: { ...connection("mcp-stdio", "mcp"), url: "stdio://tools" } },
  ],
  mcpToolDeps: {
    stdioToolsFn: async () => ({ ok: true as const, tools: [{ name: "t" }] }),
    stdioCallFn: async () => ({ ok: true as const, text: await callTool() }),
  },
});

describe.each(["ollama", "openai", "anthropic"])("ending a %s run", (template) => {
  const input = { connection: connection(template), prompt: "hi" };

  it("calls no tool once ended during the model turn", async () => {
    const stop = new AbortController();
    const callTool = vi.fn(async () => "ok");
    const fetchFn = vi.fn(async () => {
      stop.abort();
      return reply(toolReply[template]);
    });
    await expect(
      runAgentJobForConnection(input, {
        fetchFn,
        ...tools(callTool),
        signal: stop.signal,
      }),
    ).rejects.toThrow();
    expect(callTool).not.toHaveBeenCalled();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("starts no further model turn once ended during a tool call", async () => {
    const stop = new AbortController();
    const fetchFn = vi.fn(async () => reply(toolReply[template]));
    const callTool = vi.fn(async () => {
      stop.abort();
      return "ok";
    });
    await expect(
      runAgentJobForConnection(input, {
        fetchFn,
        ...tools(callTool),
        signal: stop.signal,
      }),
    ).rejects.toThrow();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(callTool).toHaveBeenCalledTimes(1);
  });
});

describe("abandoning a request", () => {
  const req = { url: "http://127.0.0.1:1/x", method: "GET" as const, timeoutMs: 60_000 };

  it("cancels the main-process request by its id", async () => {
    const stop = new AbortController();
    let id: string | undefined;
    const netCancelFn = vi.fn(async () => {});
    const pending = agentRequest(req, {
      netFetchFn: (args) => {
        id = args.requestId;
        return new Promise(() => {});
      },
      netCancelFn,
      signal: stop.signal,
    });
    stop.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(id).toMatch(/^[A-Za-z0-9-]{1,64}$/);
    expect(netCancelFn).toHaveBeenCalledWith(id);
  });

  it("aborts the renderer fetch", async () => {
    const stop = new AbortController();
    let aborted = false;
    const pending = agentRequest(req, {
      fetchFn: ((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("aborted", "AbortError"));
          });
        })) as typeof fetch,
      signal: stop.signal,
    });
    stop.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(aborted).toBe(true);
  });

  it("sends nothing when already ended", async () => {
    const netFetchFn = vi.fn();
    await expect(
      agentRequest(req, { netFetchFn, signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(netFetchFn).not.toHaveBeenCalled();
  });
});

describe("ending an OpenCode run", () => {
  it("interrupts the session on the server and polls no more", async () => {
    const stop = new AbortController();
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(url.replace("http://127.0.0.1:1", ""));
      if (url.endsWith("/api/info")) return reply({ version: "2" });
      if (url.endsWith("/api/session")) return reply({ data: { id: "s1" } });
      if (url.endsWith("/api/model")) return reply({ data: [] });
      if (url.endsWith("/model")) return reply({});
      if (url.endsWith("/prompt")) {
        return reply({ data: { id: "u1", time: { created: 1 } } });
      }
      return reply({ data: [] });
    }) as typeof fetch;
    await expect(
      runAgentJobForConnection(
        {
          connection: { ...connection("opencode", "agent"), model: "" },
          prompt: "hi",
        },
        {
          fetchFn,
          signal: stop.signal,
          sleep: async () => stop.abort(),
        },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(urls.filter((u) => u.endsWith("/interrupt"))).toEqual([
      "/api/session/s1/interrupt",
    ]);
    expect(urls.at(-1)).toBe("/api/session/s1/interrupt");
  });

  it("stops the turn on an older (v1) server too", async () => {
    const stop = new AbortController();
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      const path = url.replace("http://127.0.0.1:1", "");
      urls.push(path);
      if (path.startsWith("/api/")) return { status: 404, text: async () => "" };
      if (path === "/session") return reply({ id: "s1" });
      if (path.endsWith("/message")) stop.abort();
      return reply({});
    }) as typeof fetch;
    await expect(
      runAgentJobForConnection(
        {
          connection: { ...connection("opencode", "agent"), model: "" },
          prompt: "hi",
        },
        { fetchFn, signal: stop.signal },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(urls.slice(-2)).toEqual(["/session/s1/message", "/session/s1/abort"]);
  });
});

describe("ending during an MCP tool call", () => {
  it("does not call the tool once ended while the server connects", async () => {
    const stop = new AbortController();
    const methods: string[] = [];
    let ending = false;
    const fetchFn = (async (_url: string, init: RequestInit) => {
      const { method } = JSON.parse(String(init.body)) as { method: string };
      methods.push(method);
      if (ending && method === "initialize") stop.abort();
      const result =
        method === "tools/list"
          ? { tools: [{ name: "post", inputSchema: { type: "object" } }] }
          : { protocolVersion: "2025-03-26", capabilities: {} };
      return reply({ jsonrpc: "2.0", id: JSON.parse(String(init.body)).id, result });
    }) as typeof fetch;
    const toolset = await collectAgentTools(
      [{ connection: { ...connection("", "mcp"), url: "http://127.0.0.1:2/mcp" } }],
      { fetchFn, signal: stop.signal },
    );
    expect(toolset.definitions).toHaveLength(1);
    ending = true;
    await toolset.callTool(toolset.definitions[0].name, {});
    expect(stop.signal.aborted).toBe(true);
    expect(methods).not.toContain("tools/call");
  });
});
