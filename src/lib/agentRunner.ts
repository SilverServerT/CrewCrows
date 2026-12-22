import {
  AGENT_EXEC_TIMEOUT_MS,
  AgentExecError,
} from "./agentExec";
import {
  connectionAuthHeaders,
  joinUrlPath,
  type ConnectionEntry,
} from "./connections";
import {
  templateById,
  type ConnectionTemplate,
} from "./connectionTemplates";
import type { ConnectionSecret } from "./connectionSecrets";
import { agentRequest, type AgentTransportDeps } from "./agentTransport";
import {
  MAX_AGENT_TOOL_CALLS,
  collectAgentTools,
  type AgentMcpServer,
  type AgentToolDeps,
  type AgentToolset,
} from "./agentTools";
import {
  OPENCODE_EXEC_TIMEOUT_MS,
  runOpenCodeJob,
} from "./opencodeExec";

export type {
  AgentMcpServer,
  AgentToolDefinition,
  AgentToolDeps,
  AgentToolset,
} from "./agentTools";

/**
 * Shared-agent execution dispatcher: picks the adapter implied by the
 * connection's provider template (or the legacy Ollama fallback for
 * template-less llm connections) and runs one chat job.
 *
 * Errors carry fixed safe codes/messages — callers broadcast the message
 * to the room, so raw upstream bodies/URLs/secrets are never echoed.
 */

export type AgentExecAdapter =
  | "ollama"
  | "openai-compat"
  | "anthropic"
  | "opencode";

export type ConnectionExecAdapter = AgentExecAdapter | "mcp" | "gemini-image" | null;

export type RunAgentJobForConnectionInput = {
  connection: ConnectionEntry;
  secret?: ConnectionSecret;
  prompt: string;
};

export type RunAgentJobForConnectionDeps = AgentTransportDeps & {
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Resolved template override (tests); defaults to templateById(templateId). */
  template?: ConnectionTemplate | null;
  /** Enabled MCP connections on this (owner) device, exposed as tools. */
  mcpConnections?: AgentMcpServer[];
  /** Transport/stdio/limits overrides for MCP tool listing and calls. */
  mcpToolDeps?: AgentToolDeps;
};

export const OPENAI_COMPAT_TIMEOUT_MS = 120_000;
export const ANTHROPIC_TIMEOUT_MS = 120_000;
export const MAX_AGENT_TOOL_ITERATIONS = 5;

function resolveTemplate(
  connection: Pick<ConnectionEntry, "templateId">,
  deps: RunAgentJobForConnectionDeps,
): ConnectionTemplate | null {
  if (deps.template !== undefined) return deps.template;
  return templateById(connection.templateId);
}

export function connectionExecAdapter(
  connection: Pick<ConnectionEntry, "kind" | "templateId">,
  templateOverride?: ConnectionTemplate | null,
): ConnectionExecAdapter {
  const template =
    templateOverride !== undefined
      ? templateOverride
      : templateById(connection.templateId);
  if (template?.exec) return template.exec;
  if (connection.kind === "mcp") return "mcp";
  if (connection.kind === "llm") return "ollama";
  return null;
}

/** OpenCode's server default model is valid, so its Model field is optional. */
export function connectionAllowsEmptyModel(
  connection: Pick<ConnectionEntry, "templateId">,
  templateOverride?: ConnectionTemplate | null,
): boolean {
  const template =
    templateOverride !== undefined
      ? templateOverride
      : templateById(connection.templateId);
  return template?.exec === "opencode";
}

/** Whether a connection can execute shared-agent jobs (share picker). */
export function isConnectionRunnable(
  connection: Pick<ConnectionEntry, "kind" | "templateId">,
  templateOverride?: ConnectionTemplate | null,
): boolean {
  if (connection.kind !== "llm" && connection.kind !== "agent") return false;
  const adapter = connectionExecAdapter(connection, templateOverride);
  if (adapter === null || adapter === "mcp") return false;
  if (connection.kind === "agent" && adapter !== "opencode") return false;
  return true;
}

function requireModel(connection: ConnectionEntry): string {
  const model = connection.model?.trim() ?? "";
  if (!model) {
    throw new AgentExecError(
      "config",
      "No model configured for this shared agent (set Model on its connection).",
    );
  }
  return model;
}

function templateAuthHeaders(
  template: ConnectionTemplate | null,
  secret?: ConnectionSecret,
): Record<string, string> {
  if (template) {
    return connectionAuthHeaders(template, secret?.secret, secret?.username);
  }
  const value = typeof secret?.secret === "string" ? secret.secret.trim() : "";
  return value ? { Authorization: `Bearer ${value}` } : {};
}

function tryParseJson(bodyText: string): unknown | undefined {
  try {
    return JSON.parse(bodyText);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function throwHttpError(status: number): never {
  if (status === 401 || status === 403) {
    throw new AgentExecError(
      "auth",
      `Auth rejected by the endpoint (HTTP ${status}) — check the credential.`,
      status,
    );
  }
  throw new AgentExecError(
    "http",
    `The agent endpoint returned HTTP ${status}.`,
    status,
  );
}

function badResponse(): AgentExecError {
  return new AgentExecError(
    "bad-response",
    "The agent endpoint returned an unreadable response.",
  );
}

function emptyAnswer(): AgentExecError {
  return new AgentExecError("empty", "The agent returned an empty answer.");
}

/** Chat-completions URL for an OpenAI-compatible connection/template. */
export function openAiCompatChatUrl(
  baseUrl: string,
  template?: ConnectionTemplate | null,
): string {
  if (template?.execPath) return joinUrlPath(baseUrl, template.execPath);
  const cleaned = baseUrl.replace(/\/+$/, "");
  if (/\/openai$/i.test(cleaned)) {
    return joinUrlPath(cleaned, "/openai/chat/completions");
  }
  return joinUrlPath(cleaned, "/v1/chat/completions");
}

/** Messages URL for an Anthropic connection. */
export function anthropicMessagesUrl(baseUrl: string): string {
  return joinUrlPath(baseUrl, "/v1/messages");
}

async function runOllamaAdapter(
  connection: ConnectionEntry,
  template: ConnectionTemplate | null,
  secret: ConnectionSecret | undefined,
  prompt: string,
  deps: RunAgentJobForConnectionDeps,
): Promise<string> {
  const model = requireModel(connection);
  const base = connection.url.replace(/\/+$/, "");
  const headers = {
    "content-type": "application/json",
    ...templateAuthHeaders(template, secret),
  };
  const res = await agentRequest(
    {
      url: `${base}/api/chat`,
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        messages: [{ role: "user", content: prompt }],
      }),
      timeoutMs: deps.timeoutMs ?? AGENT_EXEC_TIMEOUT_MS,
    },
    deps,
  );
  if (res.status < 200 || res.status >= 300) throwHttpError(res.status);
  const data = tryParseJson(res.bodyText);
  if (!isRecord(data)) throw badResponse();
  const message = isRecord(data.message) ? data.message : null;
  const content = message?.content;
  if (typeof content !== "string" || !content.trim()) throw emptyAnswer();
  return content;
}

const TOOL_SYSTEM_PROMPT =
  "You can call the provided tools when they help answer the user. " +
  "Use each tool result to answer clearly; if a tool fails, explain briefly.";

function openAiMessageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    let text = "";
    for (const part of content) {
      if (typeof part === "string") {
        text += part;
      } else if (isRecord(part) && typeof part.text === "string") {
        text += part.text;
      }
    }
    return text;
  }
  if (content === undefined || content === null) return "";
  throw badResponse();
}

/** Parse a tool-call arguments payload; tolerate empty/invalid → {}. */
function parseToolArguments(raw: unknown): Record<string, unknown> {
  if (isRecord(raw)) return raw;
  if (typeof raw !== "string") return {};
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function executeToolSafely(
  toolset: AgentToolset,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  try {
    return await toolset.callTool(name, args);
  } catch {
    return "Error: the tool call failed.";
  }
}

function toolLimitText(): string {
  return `Error: tool call limit reached (${MAX_AGENT_TOOL_CALLS}).`;
}

async function collectJobToolset(
  deps: RunAgentJobForConnectionDeps,
): Promise<AgentToolset | undefined> {
  const servers = deps.mcpConnections;
  if (!Array.isArray(servers) || servers.length === 0) return undefined;
  const explicit = deps.mcpToolDeps ?? {};
  const toolDeps: AgentToolDeps = {
    ...explicit,
    ...(explicit.netFetchFn ?? deps.netFetchFn
      ? { netFetchFn: explicit.netFetchFn ?? deps.netFetchFn }
      : {}),
    ...(explicit.fetchFn ?? deps.fetchFn
      ? { fetchFn: explicit.fetchFn ?? deps.fetchFn }
      : {}),
  };
  try {
    const toolset = await collectAgentTools(servers, toolDeps);
    return toolset.definitions.length > 0 ? toolset : undefined;
  } catch {
    return undefined;
  }
}

async function runOpenAiCompatAdapter(
  connection: ConnectionEntry,
  template: ConnectionTemplate | null,
  secret: ConnectionSecret | undefined,
  prompt: string,
  deps: RunAgentJobForConnectionDeps,
  toolset?: AgentToolset,
): Promise<string> {
  const model = requireModel(connection);
  const url = openAiCompatChatUrl(connection.url, template);
  const headers = {
    "content-type": "application/json",
    ...templateAuthHeaders(template, secret),
  };
  const hasTools = Boolean(toolset && toolset.definitions.length > 0);
  const tools = toolset?.definitions ?? [];
  const messages: Array<Record<string, unknown>> = hasTools
    ? [
        { role: "system", content: TOOL_SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ]
    : [{ role: "user", content: prompt }];
  let totalToolCalls = 0;

  for (let iteration = 0; iteration < MAX_AGENT_TOOL_ITERATIONS; iteration += 1) {
    const body: Record<string, unknown> = {
      model,
      messages,
      stream: false,
    };
    if (hasTools) {
      body.tools = tools.map((tool) => ({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema,
        },
      }));
      body.tool_choice = "auto";
    }
    const res = await agentRequest(
      {
        url,
        method: "POST",
        headers,
        body: JSON.stringify(body),
        timeoutMs: deps.timeoutMs ?? OPENAI_COMPAT_TIMEOUT_MS,
      },
      deps,
    );
    if (res.status < 200 || res.status >= 300) throwHttpError(res.status);
    const data = tryParseJson(res.bodyText);
    if (!isRecord(data)) throw badResponse();
    const choices = data.choices;
    if (!Array.isArray(choices) || choices.length === 0) throw badResponse();
    const choice = isRecord(choices[0]) ? choices[0] : null;
    const message = isRecord(choice?.message) ? choice.message : null;
    if (!message) throw badResponse();
    const text = openAiMessageText(message.content);

    const rawToolCalls = Array.isArray(message.tool_calls)
      ? message.tool_calls
      : [];
    const validCalls = rawToolCalls.filter(
      (call): call is Record<string, unknown> =>
        isRecord(call) &&
        isRecord(call.function) &&
        typeof call.function.name === "string" &&
        call.function.name.trim() !== "",
    );

    if (hasTools && toolset && validCalls.length > 0) {
      const assistantToolCalls = validCalls.map((call, index) => {
        const fn = call.function as Record<string, unknown>;
        const id =
          typeof call.id === "string" && call.id.trim()
            ? call.id.trim()
            : `call_${iteration}_${index}`;
        const rawArgs = fn.arguments;
        return {
          id,
          type: typeof call.type === "string" ? call.type : "function",
          function: {
            name: String(fn.name).trim(),
            arguments:
              typeof rawArgs === "string"
                ? rawArgs
                : JSON.stringify(rawArgs ?? {}),
          },
        };
      });
      messages.push({
        role: "assistant",
        content: typeof message.content === "string" ? message.content : null,
        tool_calls: assistantToolCalls,
      });
      for (const call of assistantToolCalls) {
        let resultText: string;
        if (totalToolCalls >= MAX_AGENT_TOOL_CALLS) {
          resultText = toolLimitText();
        } else {
          totalToolCalls += 1;
          resultText = await executeToolSafely(
            toolset,
            call.function.name,
            parseToolArguments(call.function.arguments),
          );
        }
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: resultText,
        });
      }
      continue;
    }

    if (!text.trim()) throw emptyAnswer();
    return text;
  }
  throw new AgentExecError(
    "empty",
    "The agent didn't finish an answer within the tool-call limit.",
  );
}

async function runAnthropicAdapter(
  connection: ConnectionEntry,
  template: ConnectionTemplate | null,
  secret: ConnectionSecret | undefined,
  prompt: string,
  deps: RunAgentJobForConnectionDeps,
  toolset?: AgentToolset,
): Promise<string> {
  const model = requireModel(connection);
  const url = anthropicMessagesUrl(connection.url);
  const value = typeof secret?.secret === "string" ? secret.secret.trim() : "";
  const authHeaders = template
    ? connectionAuthHeaders(template, secret?.secret, secret?.username)
    : value
      ? { "x-api-key": value }
      : {};
  const headers = {
    "content-type": "application/json",
    "anthropic-version": "2023-06-01",
    ...authHeaders,
  };
  const hasTools = Boolean(toolset && toolset.definitions.length > 0);
  const tools = toolset?.definitions ?? [];
  const messages: Array<Record<string, unknown>> = [
    { role: "user", content: prompt },
  ];
  let totalToolCalls = 0;

  for (let iteration = 0; iteration < MAX_AGENT_TOOL_ITERATIONS; iteration += 1) {
    const body: Record<string, unknown> = {
      model,
      max_tokens: 2048,
      messages,
    };
    if (hasTools) {
      body.tools = tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema,
      }));
    }
    const res = await agentRequest(
      {
        url,
        method: "POST",
        headers,
        body: JSON.stringify(body),
        timeoutMs: deps.timeoutMs ?? ANTHROPIC_TIMEOUT_MS,
      },
      deps,
    );
    if (res.status < 200 || res.status >= 300) throwHttpError(res.status);
    const data = tryParseJson(res.bodyText);
    if (!isRecord(data)) throw badResponse();
    const content = data.content;
    if (!Array.isArray(content)) throw badResponse();
    let text = "";
    for (const block of content) {
      if (isRecord(block) && typeof block.text === "string") {
        text += block.text;
      }
    }

    const toolUses = content.filter(
      (block): block is Record<string, unknown> =>
        isRecord(block) &&
        block.type === "tool_use" &&
        typeof block.name === "string" &&
        block.name.trim() !== "",
    );

    if (hasTools && toolset && toolUses.length > 0) {
      const usedIds = new Map<Record<string, unknown>, string>();
      const assistantBlocks = content.map((block, index) => {
        if (!isRecord(block) || block.type !== "tool_use") return block;
        const id =
          typeof block.id === "string" && block.id.trim()
            ? block.id.trim()
            : `toolu_${iteration}_${index}`;
        if (id === block.id) return block;
        const clone = { ...block, id };
        usedIds.set(block, id);
        return clone;
      });
      messages.push({ role: "assistant", content: assistantBlocks });
      const toolResults: Array<Record<string, unknown>> = [];
      for (const block of toolUses) {
        const rawId = typeof block.id === "string" && block.id.trim()
          ? block.id.trim()
          : "";
        const id = rawId || usedIds.get(block) || `toolu_${iteration}_${toolResults.length}`;
        const input = isRecord(block.input) ? block.input : {};
        let resultText: string;
        if (totalToolCalls >= MAX_AGENT_TOOL_CALLS) {
          resultText = toolLimitText();
        } else {
          totalToolCalls += 1;
          resultText = await executeToolSafely(
            toolset,
            String(block.name).trim(),
            input,
          );
        }
        toolResults.push({
          type: "tool_result",
          tool_use_id: id,
          content: resultText,
        });
      }
      messages.push({ role: "user", content: toolResults });
      continue;
    }

    if (!text.trim()) throw emptyAnswer();
    return text;
  }
  throw new AgentExecError(
    "empty",
    "The agent didn't finish an answer within the tool-call limit.",
  );
}

export async function runAgentJobForConnection(
  input: RunAgentJobForConnectionInput,
  deps: RunAgentJobForConnectionDeps = {},
): Promise<string> {
  const { connection, secret, prompt } = input;
  const template = resolveTemplate(connection, deps);
  const adapter = connectionExecAdapter(connection, template);
  switch (adapter) {
    case "ollama":
      return runOllamaAdapter(connection, template, secret, prompt, deps);
    case "openai-compat": {
      const toolset = await collectJobToolset(deps);
      return runOpenAiCompatAdapter(
        connection,
        template,
        secret,
        prompt,
        deps,
        toolset,
      );
    }
    case "anthropic": {
      const toolset = await collectJobToolset(deps);
      return runAnthropicAdapter(
        connection,
        template,
        secret,
        prompt,
        deps,
        toolset,
      );
    }
    case "opencode":
      return runOpenCodeJob(
        {
          baseUrl: connection.url,
          connectionId: connection.id,
          prompt,
          model: connection.model?.trim() || undefined,
          secret: secret?.secret,
          username: secret?.username,
        },
        {
          fetchFn: deps.fetchFn,
          netFetchFn: deps.netFetchFn,
          timeoutMs: deps.timeoutMs ?? OPENCODE_EXEC_TIMEOUT_MS,
          pollIntervalMs: deps.pollIntervalMs,
          now: deps.now,
          sleep: deps.sleep,
        },
      );
    case "mcp":
      throw new AgentExecError(
        "unsupported",
        "MCP servers don't run chat jobs — they expose tools.",
      );
    case "gemini-image":
      throw new AgentExecError(
        "unsupported",
        "Image connections generate pictures — use “AI image” in chat.",
      );
    default:
      if (connection.kind === "agent") {
        throw new AgentExecError("unsupported", "This agent type isn't runnable yet.");
      }
      throw new AgentExecError(
        "unsupported",
        "This connection type isn't runnable yet.",
      );
  }
}
