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
  OPENCODE_EXEC_TIMEOUT_MS,
  runOpenCodeJob,
} from "./opencodeExec";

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
};

export const OPENAI_COMPAT_TIMEOUT_MS = 120_000;
export const ANTHROPIC_TIMEOUT_MS = 120_000;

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

async function runOpenAiCompatAdapter(
  connection: ConnectionEntry,
  template: ConnectionTemplate | null,
  secret: ConnectionSecret | undefined,
  prompt: string,
  deps: RunAgentJobForConnectionDeps,
): Promise<string> {
  const model = requireModel(connection);
  const url = openAiCompatChatUrl(connection.url, template);
  const headers = {
    "content-type": "application/json",
    ...templateAuthHeaders(template, secret),
  };
  const res = await agentRequest(
    {
      url,
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
        stream: false,
      }),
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
  const content = message.content;
  let text = "";
  if (typeof content === "string") {
    text = content;
  } else if (Array.isArray(content)) {
    for (const part of content) {
      if (typeof part === "string") {
        text += part;
      } else if (isRecord(part) && typeof part.text === "string") {
        text += part.text;
      }
    }
  } else if (content === undefined || content === null) {
    text = "";
  } else {
    throw badResponse();
  }
  if (!text.trim()) throw emptyAnswer();
  return text;
}

async function runAnthropicAdapter(
  connection: ConnectionEntry,
  template: ConnectionTemplate | null,
  secret: ConnectionSecret | undefined,
  prompt: string,
  deps: RunAgentJobForConnectionDeps,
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
  const res = await agentRequest(
    {
      url,
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        max_tokens: 2048,
        messages: [{ role: "user", content: prompt }],
      }),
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
  if (!text.trim()) throw emptyAnswer();
  return text;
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
    case "openai-compat":
      return runOpenAiCompatAdapter(connection, template, secret, prompt, deps);
    case "anthropic":
      return runAnthropicAdapter(connection, template, secret, prompt, deps);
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
