import { describe, expect, it } from "vitest";
import {
  anthropicMessagesUrl,
  connectionAllowsEmptyModel,
  isConnectionRunnable,
  openAiCompatChatUrl,
  runAgentJobForConnection,
  type AgentToolset,
} from "./agentRunner";
import { CHAT_AGENT_RULES } from "./agentIdentity";
import { templateById, type ConnectionTemplate } from "./connectionTemplates";
import type { ConnectionEntry } from "./connections";
import { clearOpenCodeSessionCache } from "./opencodeExec";

type Call = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  credentials?: RequestCredentials;
};

function jsonResponse(status: number, body: unknown): Response {
  const text = JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    text: async () => text,
  } as unknown as Response;
}

function textResponse(status: number, text: string): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: async () => text,
  } as unknown as Response;
}

function makeFetch(handler: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    if (init?.headers && typeof init.headers === "object") {
      for (const [k, v] of Object.entries(
        init.headers as Record<string, string>,
      )) {
        headers[k] = v;
      }
    }
    const call: Call = {
      url: String(input),
      method: String(init?.method ?? "GET"),
      headers,
      ...(typeof init?.body === "string" ? { body: init.body } : {}),
      ...(init?.credentials ? { credentials: init.credentials } : {}),
    };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

function conn(overrides: Partial<ConnectionEntry> = {}): ConnectionEntry {
  return {
    id: "conn-1",
    name: "Test LLM",
    kind: "llm",
    url: "http://localhost:11434",
    ...overrides,
  };
}

const execPathTemplate: ConnectionTemplate = {
  id: "custom-openai",
  label: "Custom OpenAI-compatible",
  summary: "Custom",
  group: "cloud",
  kind: "llm",
  auth: { type: "bearer" },
  probe: { method: "GET", path: "" },
  exec: "openai-compat",
  execPath: "/inference/chat/completions",
};

describe("adapter URL builders", () => {
  it("builds OpenAI-compatible chat URLs without doubling /v1 or /openai", () => {
    expect(
      openAiCompatChatUrl("https://api.openai.com/v1", templateById("openai")),
    ).toBe("https://api.openai.com/v1/chat/completions");
    expect(
      openAiCompatChatUrl("http://localhost:1234/v1", templateById("lm-studio")),
    ).toBe("http://localhost:1234/v1/chat/completions");
    expect(
      openAiCompatChatUrl(
        "https://generativelanguage.googleapis.com/v1beta/openai",
        templateById("gemini"),
      ),
    ).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    );
    expect(
      openAiCompatChatUrl("http://localhost:8080", templateById("llama-cpp")),
    ).toBe("http://localhost:8080/v1/chat/completions");
    expect(
      openAiCompatChatUrl("https://example.test/api", null),
    ).toBe("https://example.test/api/v1/chat/completions");
    expect(
      openAiCompatChatUrl(
        "https://integrate.api.nvidia.com/v1",
        templateById("nvidia"),
      ),
    ).toBe("https://integrate.api.nvidia.com/v1/chat/completions");
  });

  it("honours template.execPath for bases without a /v1 segment", () => {
    expect(
      openAiCompatChatUrl("https://example.test/", execPathTemplate),
    ).toBe("https://example.test/inference/chat/completions");
  });

  it("builds Anthropic messages URLs with or without /v1 in the base", () => {
    expect(anthropicMessagesUrl("https://api.anthropic.com/v1")).toBe(
      "https://api.anthropic.com/v1/messages",
    );
    expect(anthropicMessagesUrl("https://api.anthropic.com")).toBe(
      "https://api.anthropic.com/v1/messages",
    );
  });
});

describe("runAgentJobForConnection: OpenAI-compatible", () => {
  it("posts chat completions with Bearer auth and parses string content", async () => {
    const { fetchFn, calls } = makeFetch(() =>
      jsonResponse(200, {
        choices: [{ message: { role: "assistant", content: "hello back" } }],
      }),
    );
    const text = await runAgentJobForConnection(
      {
        connection: conn({
          id: "openai",
          url: "https://api.openai.com/v1",
          model: "gpt-4o-mini",
          templateId: "openai",
        }),
        secret: { secret: "sk-test-key" },
        prompt: "say hi",
      },
      { fetchFn },
    );
    expect(text).toBe("hello back");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.headers.Authorization).toBe("Bearer sk-test-key");
    expect(calls[0]?.headers["content-type"]).toBe("application/json");
    expect(calls[0]?.credentials).toBe("omit");
    expect(JSON.parse(String(calls[0]?.body))).toEqual({
      model: "gpt-4o-mini",
      messages: [{ role: "system", content: CHAT_AGENT_RULES }, { role: "user", content: "say hi" }],
      stream: false,
    });
  });

  it("uses template.execPath and parses array content parts", async () => {
    const { fetchFn, calls } = makeFetch(() =>
      jsonResponse(200, {
        choices: [
          {
            message: {
              content: [
                { type: "text", text: "Hello " },
                { type: "text", text: "GitHub" },
              ],
            },
          },
        ],
      }),
    );
    const text = await runAgentJobForConnection(
      {
        connection: conn({
          id: "gh",
          url: "https://example.test/",
          model: "openai/gpt-4o-mini",
        }),
        secret: { secret: "ghp_token" },
        prompt: "hi",
      },
      { fetchFn, template: execPathTemplate },
    );
    expect(text).toBe("Hello GitHub");
    expect(calls[0]?.url).toBe(
      "https://example.test/inference/chat/completions",
    );
    expect(calls[0]?.headers.Authorization).toBe("Bearer ghp_token");
  });

  it("omits auth for no-auth templates like LM Studio", async () => {
    const { fetchFn, calls } = makeFetch(() =>
      jsonResponse(200, { choices: [{ message: { content: "local" } }] }),
    );
    const text = await runAgentJobForConnection(
      {
        connection: conn({
          id: "lm",
          url: "http://localhost:1234/v1",
          model: "local-model",
          templateId: "lm-studio",
        }),
        prompt: "hi",
      },
      { fetchFn },
    );
    expect(text).toBe("local");
    expect(calls[0]?.headers.Authorization).toBeUndefined();
  });

  it("maps 401/403 to auth errors without echoing the upstream body", async () => {
    const { fetchFn } = makeFetch(() =>
      textResponse(
        401,
        '{"error":{"message":"Incorrect API key sk-very-secret-leak"}}',
      ),
    );
    let caught: unknown;
    try {
      await runAgentJobForConnection(
        {
          connection: conn({
            id: "openai",
            url: "https://api.openai.com/v1",
            model: "gpt-4o-mini",
            templateId: "openai",
          }),
          secret: { secret: "sk-very-secret-leak" },
          prompt: "hi",
        },
        { fetchFn },
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toMatchObject({ code: "auth", status: 401 });
    const message = (caught as Error).message;
    expect(message).toContain("401");
    expect(message.toLowerCase()).toContain("auth rejected");
    expect(message).not.toContain("sk-very-secret-leak");
    expect(message).not.toContain("Incorrect API key");
  });

  it("maps other HTTP errors, empty answers, and unreadable bodies", async () => {
    await expect(
      runAgentJobForConnection(
        {
          connection: conn({
            url: "https://api.openai.com/v1",
            model: "m",
            templateId: "openai",
          }),
          prompt: "hi",
        },
        {
          fetchFn: async () => jsonResponse(500, { error: "boom" }),
        },
      ),
    ).rejects.toMatchObject({ code: "http", status: 500 });

    await expect(
      runAgentJobForConnection(
        {
          connection: conn({
            url: "https://api.openai.com/v1",
            model: "m",
            templateId: "openai",
          }),
          prompt: "hi",
        },
        {
          fetchFn: async () =>
            jsonResponse(200, { choices: [{ message: { content: "  " } }] }),
        },
      ),
    ).rejects.toMatchObject({ code: "empty" });

    await expect(
      runAgentJobForConnection(
        {
          connection: conn({
            url: "https://api.openai.com/v1",
            model: "m",
            templateId: "openai",
          }),
          prompt: "hi",
        },
        { fetchFn: async () => textResponse(200, "not json") },
      ),
    ).rejects.toMatchObject({ code: "bad-response" });
  });

  it("uses the main-process netFetch proxy with the 120s timeout when available", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const text = await runAgentJobForConnection(
      {
        connection: conn({
          id: "openai",
          url: "https://api.openai.com/v1",
          model: "gpt-4o-mini",
          templateId: "openai",
        }),
        secret: { secret: "sk-test" },
        prompt: "hi via bridge",
      },
      {
        fetchFn: (async () => {
          throw new Error("renderer fetch should not be called");
        }) as unknown as typeof fetch,
        netFetchFn: async (args) => {
          calls.push(args as unknown as Record<string, unknown>);
          return {
            status: 200,
            bodyText: JSON.stringify({
              choices: [{ message: { content: "via bridge" } }],
            }),
          };
        },
      },
    );
    expect(text).toBe("via bridge");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://api.openai.com/v1/chat/completions",
      method: "POST",
      timeoutMs: 120000,
    });
    const proxied = calls[0] as { headers: Record<string, string> };
    expect(proxied.headers.Authorization).toBe("Bearer sk-test");
  });

  it("maps netFetch timeouts to AgentExecError timeout", async () => {
    await expect(
      runAgentJobForConnection(
        {
          connection: conn({
            url: "https://api.openai.com/v1",
            model: "m",
            templateId: "openai",
          }),
          prompt: "hi",
        },
        {
          netFetchFn: async () => {
            throw new Error(
              "Error invoking remote method 'net:fetch': Error: net:timeout",
            );
          },
        },
      ),
    ).rejects.toMatchObject({ code: "timeout" });
  });

  it("rejects when no model is configured", async () => {
    const { fetchFn } = makeFetch(() =>
      jsonResponse(200, { choices: [{ message: { content: "nope" } }] }),
    );
    await expect(
      runAgentJobForConnection(
        {
          connection: conn({
            url: "https://api.openai.com/v1",
            model: undefined,
            templateId: "openai",
          }),
          prompt: "hi",
        },
        { fetchFn },
      ),
    ).rejects.toMatchObject({
      code: "config",
      message:
        "No model configured for this shared agent (set Model on its connection).",
    });
  });
});

describe("runAgentJobForConnection: Anthropic", () => {
  it("posts /v1/messages with x-api-key + anthropic-version and joins text blocks", async () => {
    const { fetchFn, calls } = makeFetch(() =>
      jsonResponse(200, {
        content: [
          { type: "text", text: "Hello " },
          { type: "text", text: "Claude" },
        ],
      }),
    );
    const text = await runAgentJobForConnection(
      {
        connection: conn({
          id: "anthropic",
          url: "https://api.anthropic.com/v1",
          model: "claude-3-5-sonnet",
          templateId: "anthropic",
        }),
        secret: { secret: "sk-ant-key" },
        prompt: "say hi",
      },
      { fetchFn },
    );
    expect(text).toBe("Hello Claude");
    expect(calls[0]?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(calls[0]?.headers["x-api-key"]).toBe("sk-ant-key");
    expect(calls[0]?.headers["anthropic-version"]).toBe("2023-06-01");
    expect(calls[0]?.headers["content-type"]).toBe("application/json");
    expect(calls[0]?.headers.Authorization).toBeUndefined();
    expect(JSON.parse(String(calls[0]?.body))).toEqual({
      model: "claude-3-5-sonnet",
      max_tokens: 2048,
      system: CHAT_AGENT_RULES,
      messages: [{ role: "user", content: "say hi" }],
    });
  });

  it("maps 403 to auth rejected and rejects empty content", async () => {
    const errorFetch = (async () =>
      textResponse(403, '{"error":"forbidden"}')) as unknown as typeof fetch;
    await expect(
      runAgentJobForConnection(
        {
          connection: conn({
            url: "https://api.anthropic.com/v1",
            model: "claude",
            templateId: "anthropic",
          }),
          secret: { secret: "bad" },
          prompt: "hi",
        },
        { fetchFn: errorFetch },
      ),
    ).rejects.toMatchObject({ code: "auth", status: 403 });

    const emptyFetch = (async () =>
      jsonResponse(200, { content: [] })) as unknown as typeof fetch;
    await expect(
      runAgentJobForConnection(
        {
          connection: conn({
            url: "https://api.anthropic.com/v1",
            model: "claude",
            templateId: "anthropic",
          }),
          secret: { secret: "ok" },
          prompt: "hi",
        },
        { fetchFn: emptyFetch },
      ),
    ).rejects.toMatchObject({ code: "empty" });
  });
});

describe("runAgentJobForConnection: legacy Ollama", () => {
  it("falls back to native /api/chat for template-less llm connections", async () => {
    const { fetchFn, calls } = makeFetch(() =>
      jsonResponse(200, { message: { content: "local answer" } }),
    );
    const text = await runAgentJobForConnection(
      {
        connection: conn({
          id: "legacy",
          url: "http://localhost:11434/",
          model: "qwen3:8b",
          templateId: undefined,
        }),
        prompt: "hello?",
      },
      { fetchFn },
    );
    expect(text).toBe("local answer");
    expect(calls[0]?.url).toBe("http://localhost:11434/api/chat");
    expect(calls[0]?.headers.Authorization).toBeUndefined();
    expect(JSON.parse(String(calls[0]?.body))).toEqual({
      model: "qwen3:8b",
      stream: false,
      think: false,
      messages: [{ role: "system", content: CHAT_AGENT_RULES }, { role: "user", content: "hello?" }],
    });
  });

  it("still uses Ollama for a custom llm template and the Ollama template", async () => {
    for (const templateId of ["ollama", "custom"]) {
      const { fetchFn, calls } = makeFetch(() =>
        jsonResponse(200, { message: { content: `ok-${templateId}` } }),
      );
      const text = await runAgentJobForConnection(
        {
          connection: conn({
            id: `c-${templateId}`,
            url: "http://localhost:11434",
            model: "qwen3:8b",
            templateId,
          }),
          prompt: "hi",
        },
        { fetchFn },
      );
      expect(text).toBe(`ok-${templateId}`);
      expect(calls[0]?.url).toBe("http://localhost:11434/api/chat");
    }
  });

  it("requires a model for Ollama", async () => {
    const { fetchFn } = makeFetch(() =>
      jsonResponse(200, { message: { content: "nope" } }),
    );
    await expect(
      runAgentJobForConnection(
        {
          connection: conn({
            url: "http://localhost:11434",
            model: undefined,
          }),
          prompt: "hi",
        },
        { fetchFn },
      ),
    ).rejects.toMatchObject({ code: "config" });
  });
});

describe("dispatcher rejections and runnable helpers", () => {
  it("rejects MCP servers and template-less agent connections honestly", async () => {
    await expect(
      runAgentJobForConnection({
        connection: conn({
          id: "ctx",
          kind: "mcp",
          url: "https://mcp.context7.com/mcp",
          templateId: "context7",
        }),
        prompt: "hi",
      }),
    ).rejects.toMatchObject({
      code: "unsupported",
      message: "MCP servers don't run chat jobs — they expose tools.",
    });

    await expect(
      runAgentJobForConnection({
        connection: conn({
          id: "agent",
          kind: "agent",
          url: "http://localhost:4096",
          templateId: "custom",
        }),
        prompt: "hi",
      }),
    ).rejects.toMatchObject({
      code: "unsupported",
      message: "This agent type isn't runnable yet.",
    });
  });

  it("allows empty model only for the OpenCode template", () => {
    expect(connectionAllowsEmptyModel({ templateId: "opencode" })).toBe(true);
    expect(connectionAllowsEmptyModel({ templateId: "ollama" })).toBe(false);
    expect(connectionAllowsEmptyModel({ templateId: "openai" })).toBe(false);
    expect(connectionAllowsEmptyModel({ templateId: undefined })).toBe(false);
  });

  it("share picker runnable set matches dispatcher support", () => {
    expect(isConnectionRunnable({ kind: "llm", templateId: "ollama" })).toBe(
      true,
    );
    expect(isConnectionRunnable({ kind: "llm", templateId: "openai" })).toBe(
      true,
    );
    expect(isConnectionRunnable({ kind: "llm", templateId: "anthropic" })).toBe(
      true,
    );
    expect(isConnectionRunnable({ kind: "agent", templateId: "opencode" })).toBe(
      true,
    );
    expect(isConnectionRunnable({ kind: "llm", templateId: undefined })).toBe(
      true,
    );
    expect(isConnectionRunnable({ kind: "llm", templateId: "custom" })).toBe(
      true,
    );
    expect(isConnectionRunnable({ kind: "agent", templateId: "custom" })).toBe(
      false,
    );
    expect(isConnectionRunnable({ kind: "agent", templateId: undefined })).toBe(
      false,
    );
    expect(isConnectionRunnable({ kind: "mcp", templateId: "context7" })).toBe(
      false,
    );
    expect(isConnectionRunnable({ kind: "api", templateId: "custom" })).toBe(
      false,
    );
  });
});

function stdioMcpConnection(): ConnectionEntry {
  return {
    id: "mcp-1",
    name: "Mock MCP",
    kind: "mcp",
    url: "stdio://mock mcp server",
    templateId: "mcp-stdio",
  };
}

function builtinToolset(
  tools: Array<{
    name: string;
    description?: string;
    inputSchema?: Record<string, unknown>;
  }>,
  onCall: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<string> | string,
) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const toolset: AgentToolset = {
    definitions: tools.map((tool) => ({
      name: tool.name,
      description: tool.description ?? `${tool.name} builtin tool`,
      inputSchema: tool.inputSchema ?? { type: "object", properties: {} },
      server: "builtin",
      originalName: tool.name,
    })),
    warnings: [],
    callTool: async (name, args) => {
      const safeArgs =
        args && typeof args === "object" && !Array.isArray(args)
          ? (args as Record<string, unknown>)
          : {};
      calls.push({ name, args: safeArgs });
      return await onCall(name, safeArgs);
    },
  };
  return { toolset, calls };
}

function toolMcpDeps(tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>, onCall: (name: string, args: Record<string, unknown>) => Promise<{ ok: true; text: string } | { ok: false; error: string }>) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    deps: {
      stdioToolsFn: async () => ({ ok: true as const, tools }),
      stdioCallFn: async (args: {
        command: string;
        name: string;
        arguments?: Record<string, unknown>;
        timeoutMs?: number;
      }) => {
        const callArgs = args.arguments ?? {};
        calls.push({ name: args.name, args: callArgs });
        return onCall(args.name, callArgs);
      },
    },
  };
}

describe("runAgentJobForConnection: MCP tool-use loop (OpenAI-compatible)", () => {
  it("executes tool_calls, sends tool results back, and returns the final answer", async () => {
    const responses = [
      jsonResponse(200, {
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "call_1",
                  type: "function",
                  function: { name: "search", arguments: '{"q":"cats"}' },
                },
              ],
            },
          },
        ],
      }),
      jsonResponse(200, {
        choices: [{ message: { role: "assistant", content: "Found cats" } }],
      }),
    ];
    let index = 0;
    const { fetchFn, calls } = makeFetch(
      () => responses[Math.min(index++, responses.length - 1)]!,
    );
    const mcp = toolMcpDeps(
      [
        {
          name: "search",
          description: "Search docs",
          inputSchema: { type: "object", properties: { q: { type: "string" } } },
        },
      ],
      async (_name, args) => ({ ok: true, text: `result for ${String(args.q)}` }),
    );

    const text = await runAgentJobForConnection(
      {
        connection: conn({
          id: "openai",
          url: "https://api.openai.com/v1",
          model: "gpt-4o-mini",
          templateId: "openai",
        }),
        secret: { secret: "sk-test" },
        prompt: "find cats",
      },
      {
        fetchFn,
        mcpConnections: [{ connection: stdioMcpConnection() }],
        mcpToolDeps: mcp.deps,
      },
    );

    expect(text).toBe("Found cats");
    expect(calls).toHaveLength(2);
    expect(mcp.calls).toEqual([
      { name: "search", args: { q: "cats" } },
    ]);

    const firstBody = JSON.parse(String(calls[0]?.body)) as Record<string, unknown>;
    expect(firstBody.tool_choice).toBe("auto");
    expect(firstBody.tools).toEqual([
      {
        type: "function",
        function: {
          name: "search",
          description: "Search docs",
          parameters: { type: "object", properties: { q: { type: "string" } } },
        },
      },
    ]);
    const firstMessages = firstBody.messages as Array<Record<string, unknown>>;
    expect(firstMessages[0]?.role).toBe("system");
    expect(firstMessages[1]).toEqual({ role: "user", content: "find cats" });

    const secondBody = JSON.parse(String(calls[1]?.body)) as Record<string, unknown>;
    const secondMessages = secondBody.messages as Array<Record<string, unknown>>;
    expect(secondMessages.map((m) => m.role)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
    ]);
    const assistant = secondMessages[2] as {
      tool_calls: Array<{ id: string }>;
    };
    expect(assistant.tool_calls[0]?.id).toBe("call_1");
    expect(secondMessages[3]).toMatchObject({
      role: "tool",
      tool_call_id: "call_1",
    });
    expect(String(secondMessages[3]?.content)).toContain(
      "<<<UNTRUSTED_TOOL_OUTPUT>>>",
    );
    expect(String(secondMessages[3]?.content)).toContain("result for cats");
  });

  it("tolerates empty/invalid JSON arguments as {}", async () => {
    const responses = [
      jsonResponse(200, {
        choices: [
          {
            message: {
              content: "",
              tool_calls: [
                {
                  id: "bad_args",
                  type: "function",
                  function: { name: "search", arguments: "{not json" },
                },
                {
                  id: "empty_args",
                  type: "function",
                  function: { name: "search", arguments: "" },
                },
              ],
            },
          },
        ],
      }),
      jsonResponse(200, {
        choices: [{ message: { content: "done" } }],
      }),
    ];
    let index = 0;
    const { fetchFn, calls } = makeFetch(
      () => responses[Math.min(index++, responses.length - 1)]!,
    );
    const mcp = toolMcpDeps([{ name: "search" }], async () => ({
      ok: true,
      text: "ok",
    }));
    const text = await runAgentJobForConnection(
      {
        connection: conn({
          url: "https://api.openai.com/v1",
          model: "m",
          templateId: "openai",
        }),
        prompt: "hi",
      },
      {
        fetchFn,
        mcpConnections: [{ connection: stdioMcpConnection() }],
        mcpToolDeps: mcp.deps,
      },
    );
    expect(text).toBe("done");
    expect(mcp.calls).toEqual([
      { name: "search", args: {} },
      { name: "search", args: {} },
    ]);
    expect(calls).toHaveLength(2);
  });

  it("returns tool errors as tool-result text and still finishes the job", async () => {
    const responses = [
      jsonResponse(200, {
        choices: [
          {
            message: {
              tool_calls: [
                {
                  id: "call_err",
                  type: "function",
                  function: { name: "search", arguments: "{}" },
                },
              ],
            },
          },
        ],
      }),
      jsonResponse(200, {
        choices: [{ message: { content: "sorry, tool failed" } }],
      }),
    ];
    let index = 0;
    const { fetchFn, calls } = makeFetch(
      () => responses[Math.min(index++, responses.length - 1)]!,
    );
    const mcp = toolMcpDeps([{ name: "search" }], async () => ({
      ok: false,
      error: "tool exploded",
    }));
    const text = await runAgentJobForConnection(
      {
        connection: conn({
          url: "https://api.openai.com/v1",
          model: "m",
          templateId: "openai",
        }),
        prompt: "hi",
      },
      {
        fetchFn,
        mcpConnections: [{ connection: stdioMcpConnection() }],
        mcpToolDeps: mcp.deps,
      },
    );
    expect(text).toBe("sorry, tool failed");
    const secondBody = JSON.parse(String(calls[1]?.body)) as {
      messages: Array<Record<string, unknown>>;
    };
    const toolMessage = secondBody.messages.find((m) => m.role === "tool");
    expect(String(toolMessage?.content)).toContain("Error:");
    expect(String(toolMessage?.content)).toContain("tool exploded");
  });

  it("caps the loop at 10 iterations and 12 total tool calls", async () => {
    let requestCount = 0;
    const { fetchFn, calls } = makeFetch(() => {
      const n = requestCount++;
      return jsonResponse(200, {
        choices: [
          {
            message: {
              content: "",
              tool_calls: [
                {
                  id: `call_${n}_a`,
                  type: "function",
                  function: { name: "ping", arguments: "{}" },
                },
                {
                  id: `call_${n}_b`,
                  type: "function",
                  function: { name: "ping", arguments: "{}" },
                },
              ],
            },
          },
        ],
      });
    });
    const mcp = toolMcpDeps([{ name: "ping" }], async () => ({
      ok: true,
      text: "pong",
    }));
    await expect(
      runAgentJobForConnection(
        {
          connection: conn({
            url: "https://api.openai.com/v1",
            model: "m",
            templateId: "openai",
          }),
          prompt: "loop forever",
        },
        {
          fetchFn,
          mcpConnections: [{ connection: stdioMcpConnection() }],
          mcpToolDeps: mcp.deps,
        },
      ),
    ).rejects.toMatchObject({ code: "empty" });
    expect(calls).toHaveLength(10);
    expect(mcp.calls).toHaveLength(12);
  });

  it("keeps the no-tools request unchanged when collection yields zero tools", async () => {
    const { fetchFn, calls } = makeFetch(() =>
      jsonResponse(200, { choices: [{ message: { content: "plain" } }] }),
    );
    const mcp = toolMcpDeps([], async () => ({ ok: true, text: "never" }));
    const text = await runAgentJobForConnection(
      {
        connection: conn({
          url: "https://api.openai.com/v1",
          model: "m",
          templateId: "openai",
        }),
        prompt: "hi",
      },
      {
        fetchFn,
        mcpConnections: [{ connection: stdioMcpConnection() }],
        mcpToolDeps: mcp.deps,
      },
    );
    expect(text).toBe("plain");
    expect(JSON.parse(String(calls[0]?.body))).toEqual({
      model: "m",
      messages: [{ role: "system", content: CHAT_AGENT_RULES }, { role: "user", content: "hi" }],
      stream: false,
    });
  });
});

describe("runAgentJobForConnection: MCP tool-use loop (Anthropic)", () => {
  it("executes tool_use blocks, sends tool_result back, and returns final text", async () => {
    const toolUseBlocks = [
      { type: "text", text: "Let me check." },
      {
        type: "tool_use",
        id: "toolu_1",
        name: "search",
        input: { q: "dogs" },
      },
    ];
    const responses = [
      jsonResponse(200, { content: toolUseBlocks }),
      jsonResponse(200, { content: [{ type: "text", text: "Found dogs" }] }),
    ];
    let index = 0;
    const { fetchFn, calls } = makeFetch(
      () => responses[Math.min(index++, responses.length - 1)]!,
    );
    const mcp = toolMcpDeps(
      [
        {
          name: "search",
          description: "Search docs",
          inputSchema: { type: "object", properties: { q: { type: "string" } } },
        },
      ],
      async (_name, args) => ({ ok: true, text: `result for ${String(args.q)}` }),
    );
    const text = await runAgentJobForConnection(
      {
        connection: conn({
          id: "anthropic",
          url: "https://api.anthropic.com/v1",
          model: "claude-3-5-sonnet",
          templateId: "anthropic",
        }),
        secret: { secret: "sk-ant-key" },
        prompt: "find dogs",
      },
      {
        fetchFn,
        mcpConnections: [{ connection: stdioMcpConnection() }],
        mcpToolDeps: mcp.deps,
      },
    );
    expect(text).toBe("Found dogs");
    expect(calls).toHaveLength(2);
    expect(mcp.calls).toEqual([{ name: "search", args: { q: "dogs" } }]);

    const firstBody = JSON.parse(String(calls[0]?.body)) as Record<string, unknown>;
    expect(firstBody.tools).toEqual([
      {
        name: "search",
        description: "Search docs",
        input_schema: { type: "object", properties: { q: { type: "string" } } },
      },
    ]);
    expect(firstBody.max_tokens).toBe(2048);

    const secondBody = JSON.parse(String(calls[1]?.body)) as {
      messages: Array<Record<string, unknown>>;
    };
    expect(secondBody.messages).toHaveLength(3);
    expect(secondBody.messages[0]).toEqual({ role: "user", content: "find dogs" });
    expect(secondBody.messages[1]).toEqual({
      role: "assistant",
      content: toolUseBlocks,
    });
    const toolMessage = secondBody.messages[2] as {
      role: string;
      content: Array<Record<string, unknown>>;
    };
    expect(toolMessage.role).toBe("user");
    expect(toolMessage.content[0]).toMatchObject({
      type: "tool_result",
      tool_use_id: "toolu_1",
    });
    expect(String(toolMessage.content[0]?.content)).toContain(
      "<<<UNTRUSTED_TOOL_OUTPUT>>>",
    );
    expect(String(toolMessage.content[0]?.content)).toContain("result for dogs");
  });

  it("tolerates non-object tool input and caps iterations/tool calls", async () => {
    let requestCount = 0;
    const { fetchFn, calls } = makeFetch(() => {
      const n = requestCount++;
      return jsonResponse(200, {
        content: [
          { type: "tool_use", id: `toolu_${n}_a`, name: "ping", input: "bad" },
          { type: "tool_use", id: `toolu_${n}_b`, name: "ping", input: {} },
        ],
      });
    });
    const mcp = toolMcpDeps([{ name: "ping" }], async () => ({
      ok: true,
      text: "pong",
    }));
    await expect(
      runAgentJobForConnection(
        {
          connection: conn({
            url: "https://api.anthropic.com/v1",
            model: "claude",
            templateId: "anthropic",
          }),
          prompt: "loop",
        },
        {
          fetchFn,
          mcpConnections: [{ connection: stdioMcpConnection() }],
          mcpToolDeps: mcp.deps,
        },
      ),
    ).rejects.toMatchObject({ code: "empty" });
    expect(calls).toHaveLength(10);
    expect(mcp.calls).toHaveLength(12);
    for (const call of mcp.calls) {
      expect(call.args).toEqual({});
    }
  });
});

describe("runAgentJobForConnection: Ollama tool use", () => {
  it("sends one tool-less request and returns content", async () => {
    const { fetchFn, calls } = makeFetch(() =>
      jsonResponse(200, { message: { content: "plain answer" } }),
    );
    const text = await runAgentJobForConnection(
      {
        connection: conn({
          url: "http://localhost:11434/",
          model: "qwen3:8b",
          templateId: "ollama",
        }),
        prompt: "hi",
      },
      { fetchFn },
    );
    expect(text).toBe("plain answer");
    expect(calls).toHaveLength(1);
    const body = JSON.parse(String(calls[0]?.body)) as Record<string, unknown>;
    expect(body).not.toHaveProperty("tools");
    expect(body).toEqual({
      model: "qwen3:8b",
      stream: false,
      think: false,
      messages: [{ role: "system", content: CHAT_AGENT_RULES }, { role: "user", content: "hi" }],
    });
  });

  it("runs a builtin tool loop and returns the final answer", async () => {
    const responses = [
      jsonResponse(200, {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [
            {
              function: {
                name: "repo_status",
                arguments: { verbose: true },
              },
            },
          ],
        },
      }),
      jsonResponse(200, {
        message: { role: "assistant", content: "All clean" },
      }),
    ];
    let index = 0;
    const { fetchFn, calls } = makeFetch(
      () => responses[Math.min(index++, responses.length - 1)]!,
    );
    const builtin = builtinToolset(
      [
        {
          name: "repo_status",
          description: "Show repo status",
          inputSchema: {
            type: "object",
            properties: { verbose: { type: "boolean" } },
          },
        },
      ],
      async (_name, args) => `status verbose=${String(args.verbose)}`,
    );

    const text = await runAgentJobForConnection(
      {
        connection: conn({
          url: "http://localhost:11434",
          model: "qwen3:8b",
          templateId: "ollama",
        }),
        prompt: "check repo",
      },
      { fetchFn, builtinTools: builtin.toolset },
    );

    expect(text).toBe("All clean");
    expect(calls).toHaveLength(2);
    expect(builtin.calls).toEqual([
      { name: "repo_status", args: { verbose: true } },
    ]);
    const firstBody = JSON.parse(String(calls[0]?.body)) as Record<
      string,
      unknown
    >;
    expect(firstBody.tools).toEqual([
      {
        type: "function",
        function: {
          name: "repo_status",
          description: "Show repo status",
          parameters: {
            type: "object",
            properties: { verbose: { type: "boolean" } },
          },
        },
      },
    ]);
    expect(firstBody).not.toHaveProperty("tool_choice");

    const secondBody = JSON.parse(String(calls[1]?.body)) as {
      messages: Array<Record<string, unknown>>;
    };
    const assistant = secondBody.messages.find((m) => m.role === "assistant");
    expect(assistant?.tool_calls).toEqual([
      {
        type: "function",
        function: { name: "repo_status", arguments: { verbose: true } },
      },
    ]);
    const toolMessage = secondBody.messages.find((m) => m.role === "tool");
    expect(toolMessage).toEqual({
      role: "tool",
      content: "status verbose=true",
    });
  });

  it("merges builtin and MCP tools with unique names and routes each call", async () => {
    const responses = [
      jsonResponse(200, {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [
            { function: { name: "repo_status", arguments: "{}" } },
            { function: { name: "search", arguments: '{"q":"cats"}' } },
            { function: { name: "Mock_MCP_repo_status", arguments: {} } },
          ],
        },
      }),
      jsonResponse(200, {
        message: { role: "assistant", content: "merged done" },
      }),
    ];
    let index = 0;
    const { fetchFn, calls } = makeFetch(
      () => responses[Math.min(index++, responses.length - 1)]!,
    );
    const builtin = builtinToolset(
      [
        {
          name: "repo_status",
          description: "Builtin repo status",
          inputSchema: { type: "object", properties: {} },
        },
      ],
      async () => "builtin clean",
    );
    const mcp = toolMcpDeps(
      [
        {
          name: "search",
          description: "Search docs",
          inputSchema: { type: "object", properties: { q: { type: "string" } } },
        },
        {
          name: "repo_status",
          description: "MCP repo status",
          inputSchema: { type: "object", properties: {} },
        },
      ],
      async (name, args) => ({
        ok: true,
        text: `mcp ${name} ${JSON.stringify(args)}`,
      }),
    );

    const text = await runAgentJobForConnection(
      {
        connection: conn({
          url: "http://localhost:11434",
          model: "qwen3:8b",
          templateId: "ollama",
        }),
        prompt: "check everything",
      },
      {
        fetchFn,
        builtinTools: builtin.toolset,
        mcpConnections: [{ connection: stdioMcpConnection() }],
        mcpToolDeps: mcp.deps,
      },
    );

    expect(text).toBe("merged done");
    expect(calls).toHaveLength(2);
    expect(builtin.calls).toEqual([
      { name: "repo_status", args: {} },
    ]);
    expect(mcp.calls).toEqual([
      { name: "search", args: { q: "cats" } },
      { name: "repo_status", args: {} },
    ]);

    const firstBody = JSON.parse(String(calls[0]?.body)) as {
      tools: Array<{ function: { name: string; description: string } }>;
    };
    const names = firstBody.tools.map((tool) => tool.function.name);
    expect(names).toEqual(["repo_status", "search", "Mock_MCP_repo_status"]);
    expect(new Set(names).size).toBe(names.length);
    expect(firstBody.tools[0]?.function.description).toBe("Builtin repo status");
    expect(firstBody.tools[2]?.function.description).toBe("MCP repo status");

    const secondBody = JSON.parse(String(calls[1]?.body)) as {
      messages: Array<Record<string, unknown>>;
    };
    const toolMessages = secondBody.messages.filter((m) => m.role === "tool");
    const toolContents = toolMessages.map((m) => String(m.content));
    expect(toolContents[0]).toBe("builtin clean");
    expect(toolContents[1]).toContain("<<<UNTRUSTED_TOOL_OUTPUT>>>");
    expect(toolContents[1]).toContain('mcp search {"q":"cats"}');
    expect(toolContents[2]).toContain("<<<UNTRUSTED_TOOL_OUTPUT>>>");
    expect(toolContents[2]).toContain("mcp repo_status {}");
  });

  it("tolerates malformed and unknown tool calls and still answers", async () => {
    const responses = [
      jsonResponse(200, {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [
            { function: { name: "does_not_exist", arguments: "" } },
            { function: { name: "repo_status", arguments: "{not json" } },
            { not_a_function: true },
          ],
        },
      }),
      jsonResponse(200, { message: { content: "recovered" } }),
    ];
    let index = 0;
    const { fetchFn, calls } = makeFetch(
      () => responses[Math.min(index++, responses.length - 1)]!,
    );
    const builtin = builtinToolset(
      [{ name: "repo_status" }],
      async () => {
        throw new Error("repo boom");
      },
    );
    const mcp = toolMcpDeps([{ name: "search" }], async () => ({
      ok: true,
      text: "unused",
    }));

    const text = await runAgentJobForConnection(
      {
        connection: conn({
          url: "http://localhost:11434",
          model: "qwen3:8b",
          templateId: "ollama",
        }),
        prompt: "try broken calls",
      },
      {
        fetchFn,
        builtinTools: builtin.toolset,
        mcpConnections: [{ connection: stdioMcpConnection() }],
        mcpToolDeps: mcp.deps,
      },
    );

    expect(text).toBe("recovered");
    expect(builtin.calls).toEqual([{ name: "repo_status", args: {} }]);
    const secondBody = JSON.parse(String(calls[1]?.body)) as {
      messages: Array<Record<string, unknown>>;
    };
    const toolMessages = secondBody.messages.filter((m) => m.role === "tool");
    expect(toolMessages).toHaveLength(3);
    for (const message of toolMessages) {
      expect(String(message.content)).toMatch(/^Error:/);
    }
    expect(String(toolMessages[0]?.content)).toContain("unknown tool");
    expect(toolMessages[1]?.content).toBe("Error: repo boom");
    expect(String(toolMessages[2]?.content)).toContain("unknown tool");
  });

  it("returns the tool call limit text to the model once the cap is reached", async () => {
    const responses = [
      jsonResponse(200, {
        message: {
          role: "assistant",
          content: "",
          tool_calls: Array.from({ length: 13 }, () => ({
            function: { name: "ping", arguments: "{}" },
          })),
        },
      }),
      jsonResponse(200, { message: { content: "done after limit" } }),
    ];
    let index = 0;
    const { fetchFn, calls } = makeFetch(
      () => responses[Math.min(index++, responses.length - 1)]!,
    );
    const builtin = builtinToolset([{ name: "ping" }], async () => "pong");

    const text = await runAgentJobForConnection(
      {
        connection: conn({
          url: "http://localhost:11434",
          model: "qwen3:8b",
          templateId: "ollama",
        }),
        prompt: "many calls",
      },
      { fetchFn, builtinTools: builtin.toolset },
    );

    expect(text).toBe("done after limit");
    expect(calls).toHaveLength(2);
    expect(builtin.calls).toHaveLength(12);
    const secondBody = JSON.parse(String(calls[1]?.body)) as {
      messages: Array<Record<string, unknown>>;
    };
    const toolMessages = secondBody.messages.filter((m) => m.role === "tool");
    expect(toolMessages).toHaveLength(13);
    expect(toolMessages[12]?.content).toBe(
      "Error: tool call limit reached (12).",
    );
  });

  it("caps the loop at 10 iterations and 12 total calls across builtin and MCP", async () => {
    const { fetchFn, calls } = makeFetch(() => {
      return jsonResponse(200, {
        message: {
          role: "assistant",
          content: "",
          tool_calls: [
            {
              function: { name: "builtin_ping", arguments: "{}" },
            },
            {
              function: { name: "mcp_ping", arguments: "{}" },
            },
          ],
        },
      });
    });
    const builtin = builtinToolset(
      [{ name: "builtin_ping" }],
      async () => "builtin pong",
    );
    const mcp = toolMcpDeps([{ name: "mcp_ping" }], async () => ({
      ok: true,
      text: "mcp pong",
    }));

    await expect(
      runAgentJobForConnection(
        {
          connection: conn({
            url: "http://localhost:11434",
            model: "qwen3:8b",
            templateId: "ollama",
          }),
          prompt: "loop forever",
        },
        {
          fetchFn,
          builtinTools: builtin.toolset,
          mcpConnections: [{ connection: stdioMcpConnection() }],
          mcpToolDeps: mcp.deps,
        },
      ),
    ).rejects.toMatchObject({
      code: "empty",
      message: "The agent didn't finish an answer within the tool-call limit.",
    });
    expect(calls).toHaveLength(10);
    expect(builtin.calls).toHaveLength(6);
    expect(mcp.calls).toHaveLength(6);
  });
});

describe("runAgentJobForConnection: agent identity prompt", () => {
  const identity =
    'You are a Crow named Crowly and are part of the Crow Crew "Night Watch".';
  const prompt = `${identity}\n\n${CHAT_AGENT_RULES}`;

  it("sends identity as a single system message for OpenAI-compatible, with optional tools", async () => {
    const { fetchFn, calls } = makeFetch(() =>
      jsonResponse(200, {
        choices: [{ message: { role: "assistant", content: "hello" } }],
      }),
    );
    const text = await runAgentJobForConnection(
      {
        connection: conn({
          id: "openai-id",
          url: "https://api.openai.com/v1",
          model: "gpt-4o-mini",
          templateId: "openai",
        }),
        prompt: "say hi",
        agentName: "Crowly",
        crewName: "Night Watch",
      },
      { fetchFn },
    );
    expect(text).toBe("hello");
    const body = JSON.parse(String(calls[0]?.body)) as {
      messages: Array<Record<string, unknown>>;
    };
    expect(body.messages).toEqual([
      { role: "system", content: prompt },
      { role: "user", content: "say hi" },
    ]);

    const toolsFetch = makeFetch(() =>
      jsonResponse(200, {
        choices: [{ message: { role: "assistant", content: "tool done" } }],
      }),
    );
    const builtin = builtinToolset([{ name: "ping" }], () => "pong");
    await runAgentJobForConnection(
      {
        connection: conn({
          id: "openai-id-tools",
          url: "https://api.openai.com/v1",
          model: "gpt-4o-mini",
          templateId: "openai",
        }),
        prompt: "use a tool",
        agentName: "Crowly",
        crewName: "Night Watch",
      },
      { fetchFn: toolsFetch.fetchFn, builtinTools: builtin.toolset },
    );
    const toolBody = JSON.parse(
      String(toolsFetch.calls[0]?.body),
    ) as { messages: Array<{ role: string; content: string }> };
    const systemMessages = toolBody.messages.filter(
      (m) => m.role === "system",
    );
    expect(systemMessages).toHaveLength(1);
    expect(systemMessages[0]?.content).toContain(identity);
    expect(systemMessages[0]?.content).toContain(
      "You can call the provided tools",
    );
    expect(toolBody.messages.filter((m) => m.role === "user")).toEqual([
      { role: "user", content: "use a tool" },
    ]);
  });

  it("sends identity as a system message for Ollama (templates and legacy)", async () => {
    for (const templateId of ["ollama", undefined]) {
      const { fetchFn, calls } = makeFetch(() =>
        jsonResponse(200, { message: { content: "local" } }),
      );
      const text = await runAgentJobForConnection(
        {
          connection: conn({
            id: `ollama-id-${templateId ?? "legacy"}`,
            url: "http://localhost:11434",
            model: "qwen3:8b",
            templateId,
          }),
          prompt: "hello",
          agentName: "Crowly",
          crewName: "Night Watch",
        },
        { fetchFn },
      );
      expect(text).toBe("local");
      const body = JSON.parse(String(calls[0]?.body)) as {
        messages: Array<Record<string, unknown>>;
      };
      expect(body.messages).toEqual([
        { role: "system", content: prompt },
        { role: "user", content: "hello" },
      ]);
    }
  });

  it("sends identity as Anthropic's top-level system field, never as a user message", async () => {
    const { fetchFn, calls } = makeFetch(() =>
      jsonResponse(200, { content: [{ type: "text", text: "claude" }] }),
    );
    const text = await runAgentJobForConnection(
      {
        connection: conn({
          id: "anthropic-id",
          url: "https://api.anthropic.com/v1",
          model: "claude-3-5-sonnet",
          templateId: "anthropic",
        }),
        secret: { secret: "sk-ant-key" },
        prompt: "say hi",
        agentName: "Crowly",
        crewName: "Night Watch",
      },
      { fetchFn },
    );
    expect(text).toBe("claude");
    const body = JSON.parse(String(calls[0]?.body)) as {
      system?: string;
      messages: Array<Record<string, unknown>>;
    };
    expect(body.system).toBe(prompt);
    expect(body.messages).toEqual([{ role: "user", content: "say hi" }]);

    const toolsFetch = makeFetch(() =>
      jsonResponse(200, { content: [{ type: "text", text: "tools" }] }),
    );
    const builtin = builtinToolset([{ name: "ping" }], () => "pong");
    await runAgentJobForConnection(
      {
        connection: conn({
          id: "anthropic-id-tools",
          url: "https://api.anthropic.com/v1",
          model: "claude-3-5-sonnet",
          templateId: "anthropic",
        }),
        prompt: "use tool",
        agentName: "Crowly",
        crewName: "Night Watch",
      },
      { fetchFn: toolsFetch.fetchFn, builtinTools: builtin.toolset },
    );
    const toolBody = JSON.parse(String(toolsFetch.calls[0]?.body)) as {
      system?: string;
      messages: Array<Record<string, unknown>>;
    };
    expect(toolBody.system).toContain(identity);
    expect(toolBody.system).toContain("You can call the provided tools");
    expect(toolBody.messages).toEqual([{ role: "user", content: "use tool" }]);
  });

  it("injects shared workspace knowledge context into adapter system prompts", async () => {
    const context =
      "Shared workspace knowledge (from the bound repo on this device):\n\n### .crewcrows/KNOWLEDGE.md\nBranch collab.";
    const openAi = makeFetch(() =>
      jsonResponse(200, {
        choices: [{ message: { role: "assistant", content: "ok" } }],
      }),
    );
    await runAgentJobForConnection(
      {
        connection: conn({
          id: "openai-context",
          url: "https://api.openai.com/v1",
          model: "gpt-4o-mini",
          templateId: "openai",
        }),
        prompt: "use context",
        agentName: "Crowly",
        crewName: "Night Watch",
        systemContext: context,
      },
      { fetchFn: openAi.fetchFn },
    );
    const openAiBody = JSON.parse(String(openAi.calls[0]?.body)) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(openAiBody.messages[0]?.content).toContain(identity);
    expect(openAiBody.messages[0]?.content).toContain(context);

    const anthropic = makeFetch(() =>
      jsonResponse(200, { content: [{ type: "text", text: "ok" }] }),
    );
    await runAgentJobForConnection(
      {
        connection: conn({
          id: "anthropic-context",
          url: "https://api.anthropic.com/v1",
          model: "claude-3-5-sonnet",
          templateId: "anthropic",
        }),
        prompt: "use context",
        agentName: "Crowly",
        crewName: "Night Watch",
        systemContext: context,
      },
      { fetchFn: anthropic.fetchFn },
    );
    const anthropicBody = JSON.parse(String(anthropic.calls[0]?.body)) as {
      system?: string;
    };
    expect(anthropicBody.system).toContain(context);
  });

  it("prepends identity to the OpenCode job prompt", async () => {
    clearOpenCodeSessionCache();
    let promptCount = 0;
    const { fetchFn, calls } = makeFetch((call) => {
      if (call.url.endsWith("/api/info")) {
        return jsonResponse(200, { version: "2.4.2" });
      }
      if (call.method === "POST" && call.url.endsWith("/api/session")) {
        return jsonResponse(200, { data: { id: "ses_identity" } });
      }
      if (call.url.includes("/api/session/ses_identity/prompt")) {
        promptCount += 1;
        return jsonResponse(200, {
          data: {
            id: `msg_u${promptCount}`,
            time: { created: promptCount * 1000 },
          },
        });
      }
      if (call.url.includes("/api/session/ses_identity/permission")) {
        return jsonResponse(200, { data: [] });
      }
      if (call.url.includes("/api/session/ses_identity/message")) {
        return jsonResponse(200, {
          data: [
            {
              id: "msg_i1",
              type: "idle",
              outcome: "succeeded",
              time: { created: 1030 },
            },
            {
              id: "msg_a1",
              type: "assistant",
              time: { created: 1010 },
              content: [{ type: "text", text: "identity answer" }],
            },
            {
              id: `msg_u${promptCount}`,
              type: "user",
              time: { created: promptCount * 1000 },
            },
          ],
        });
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });

    const text = await runAgentJobForConnection(
      {
        connection: conn({
          id: "oc-identity-conn",
          name: "OpenCode",
          kind: "agent",
          url: "http://127.0.0.1:4096",
          templateId: "opencode",
        }),
        prompt: "hello opencode",
        agentName: "Crowly",
        crewName: "Night Watch",
      },
      { fetchFn, pollIntervalMs: 1 },
    );
    expect(text).toBe("identity answer");
    const promptCall = calls.find((c) => c.url.endsWith("/prompt"));
    expect(JSON.parse(String(promptCall?.body))).toEqual({
      text: `${prompt}\n\nhello opencode`,
    });
  });
});
