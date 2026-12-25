import {
  isConnectionEnabled,
  type ConnectionEntry,
  type NetFetchFn,
} from "./connections";
import type { ConnectionSecret } from "./connectionSecrets";
import type { ConnectionTemplate } from "./connectionTemplates";
import { wrapUntrustedToolOutput } from "./untrustedContent";
import {
  MCP_TIMEOUT_MS,
  callMcpTool,
  listMcpTools,
  type McpDeps,
  type McpTool,
  type StdioCallFn,
  type StdioToolsFn,
} from "./mcp";

/**
 * Enabled MCP connections exposed as LLM-callable tools.
 *
 * Each MCP server is listed once per job (tolerating per-server failures);
 * tool names are sanitized to the OpenAI function-name charset and
 * disambiguated on collisions. Calls route back to the server that
 * originally exposed the tool; failures/timeouts come back as plain
 * tool-result text so the model can respond gracefully instead of
 * failing the job.
 */

export const MAX_AGENT_TOOLS = 32;
export const MAX_AGENT_TOOL_CALLS = 12;
export const MAX_AGENT_TOOL_RESULT_CHARS = 8000;
export const AGENT_TOOL_NAME_MAX_LENGTH = 64;
const FALLBACK_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {},
};

/** One enabled MCP server + its resolved secret (never persisted here). */
export type AgentMcpServer = {
  connection: ConnectionEntry;
  secret?: ConnectionSecret;
  /** Optional Basic username override (falls back to secret.username). */
  username?: string;
};

export type AgentToolDefinition = {
  /** Sanitized, unique name sent to the LLM. */
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** MCP server display name (connection.name or connection.id). */
  server: string;
  originalName: string;
};

export type AgentToolDeps = {
  /** Desktop main-process fetch proxy (tests inject a fake). */
  netFetchFn?: NetFetchFn;
  /** Renderer fetch fallback (tests inject a fake). */
  fetchFn?: typeof fetch;
  /** Ends the job: no further request goes to an HTTP server. */
  signal?: AbortSignal;
  /** List/call timeout fallback. */
  timeoutMs?: number;
  /** Per-tools/list timeout override. */
  listTimeoutMs?: number;
  /** Per-tools/call timeout override. */
  toolCallTimeoutMs?: number;
  /** Optional template override applied to all servers (tests). */
  template?: ConnectionTemplate | null;
  /** Stdio desktop IPC overrides (tests inject fakes). */
  stdioToolsFn?: StdioToolsFn;
  stdioCallFn?: StdioCallFn;
  /**
   * Asks the owner before a call to a server with `askBeforeTools`. Without
   * it, such a call is refused.
   */
  mayUseTool?: (
    connection: ConnectionEntry,
    tool: string,
    args: Record<string, unknown>,
  ) => Promise<boolean>;
  /** Cap on total exposed tools (default 32). */
  maxTools?: number;
  /** Cap on total tool calls per job (default 8). */
  maxToolCalls?: number;
  /** Cap on returned result text length (default 8000 chars). */
  maxResultChars?: number;
};

export type AgentToolset = {
  definitions: AgentToolDefinition[];
  /** Execute one exposed tool; always resolves to tool-result text. */
  callTool: (name: string, args: unknown) => Promise<string>;
  /** Non-fatal per-server problems (never contains secrets). */
  warnings: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function formatTimeout(timeoutMs: number): string {
  if (timeoutMs >= 1000) return `${Math.round(timeoutMs / 1000)}s`;
  return `${timeoutMs}ms`;
}

/** OpenAI function names allow [a-zA-Z0-9_-]{1,64}. */
export function sanitizeAgentToolName(raw: string): string {
  const cleaned =
    typeof raw === "string"
      ? raw
          .trim()
          .replace(/[^a-zA-Z0-9_-]+/g, "_")
          .replace(/^_+|_+$/g, "")
      : "";
  const base = cleaned || "tool";
  return base.slice(0, AGENT_TOOL_NAME_MAX_LENGTH);
}

function fitWithSuffix(base: string, suffix: string): string {
  const maxBase = Math.max(1, AGENT_TOOL_NAME_MAX_LENGTH - suffix.length);
  return `${base.slice(0, maxBase)}${suffix}`;
}

function uniqueToolName(
  originalName: string,
  serverName: string,
  taken: Set<string>,
): string {
  const base = sanitizeAgentToolName(originalName);
  if (!taken.has(base)) return base;
  const serverSlug = sanitizeAgentToolName(serverName).slice(0, 24);
  const prefixedBase = fitWithSuffix(`${serverSlug}_${base}`, "");
  if (prefixedBase && !taken.has(prefixedBase)) return prefixedBase;
  for (let n = 2; n < 10_000; n += 1) {
    const candidate = fitWithSuffix(prefixedBase || base, `_${n}`);
    if (!taken.has(candidate)) return candidate;
  }
  // Practically unreachable; still return a valid charset/length name.
  return fitWithSuffix("tool", `_${taken.size}`);
}

function normalizeInputSchema(schema: unknown): Record<string, unknown> {
  if (isRecord(schema) && Object.keys(schema).length > 0) {
    return { ...schema };
  }
  return { ...FALLBACK_SCHEMA };
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const suffix = "\n…[truncated]";
  if (maxChars <= suffix.length) return text.slice(0, Math.max(0, maxChars));
  return `${text.slice(0, maxChars - suffix.length)}${suffix}`;
}

function errorText(message: string, maxChars: number): string {
  const clean = typeof message === "string" && message.trim() ? message.trim() : "unknown error";
  return truncateText(`Error: ${clean}`, maxChars);
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => Error,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(onTimeout()), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function mcpDepsFor(
  server: AgentMcpServer,
  deps: AgentToolDeps,
  timeoutMs: number,
): McpDeps {
  const secret = server.secret?.secret;
  const username =
    server.username !== undefined ? server.username : server.secret?.username;
  const out: McpDeps = {
    ...(deps.netFetchFn ? { netFetchFn: deps.netFetchFn } : {}),
    ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {}),
    ...(deps.signal ? { signal: deps.signal } : {}),
    ...(deps.template !== undefined ? { template: deps.template } : {}),
    ...(deps.stdioToolsFn ? { stdioToolsFn: deps.stdioToolsFn } : {}),
    ...(deps.stdioCallFn ? { stdioCallFn: deps.stdioCallFn } : {}),
    timeoutMs,
  };
  if (secret) out.secret = secret;
  if (username) out.username = username;
  return out;
}

function serverLabel(connection: ConnectionEntry): string {
  return connection.name?.trim() || connection.id;
}

/**
 * Gather tools from enabled MCP connections on this device. Failures are
 * tolerated per server (recorded in `warnings`); never throws for a broken
 * server and never calls non-MCP or disabled connections.
 */
export async function collectAgentTools(
  servers: AgentMcpServer[],
  deps: AgentToolDeps = {},
): Promise<AgentToolset> {
  const maxTools = Math.max(1, Math.floor(deps.maxTools ?? MAX_AGENT_TOOLS));
  const maxToolCalls = Math.max(
    1,
    Math.floor(deps.maxToolCalls ?? MAX_AGENT_TOOL_CALLS),
  );
  const maxResultChars = Math.max(
    1,
    Math.floor(deps.maxResultChars ?? MAX_AGENT_TOOL_RESULT_CHARS),
  );
  const listTimeoutMs =
    deps.listTimeoutMs ?? deps.timeoutMs ?? MCP_TIMEOUT_MS;
  const callTimeoutMs =
    deps.toolCallTimeoutMs ?? deps.timeoutMs ?? MCP_TIMEOUT_MS;

  const eligible = (Array.isArray(servers) ? servers : []).filter(
    (server) =>
      Boolean(server) &&
      Boolean(server.connection) &&
      server.connection.kind === "mcp" &&
      isConnectionEnabled(server.connection),
  );

  const listed = await Promise.all(
    eligible.map(async (server) => {
      const label = serverLabel(server.connection);
      try {
        const result = await withTimeout(
          listMcpTools(
            server.connection,
            mcpDepsFor(server, deps, listTimeoutMs),
          ),
          listTimeoutMs,
          () =>
            new Error(
              `timed out after ${formatTimeout(listTimeoutMs)}.`,
            ),
        );
        if (!result.ok) {
          return {
            server,
            label,
            ok: false as const,
            error: result.error || "couldn't list tools.",
          };
        }
        return { server, label, ok: true as const, tools: result.tools };
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : "couldn't list tools.";
        return { server, label, ok: false as const, error: message };
      }
    }),
  );

  const definitions: AgentToolDefinition[] = [];
  const warnings: string[] = [];
  const byName = new Map<
    string,
    { server: AgentMcpServer; originalName: string }
  >();
  const taken = new Set<string>();

  for (const entry of listed) {
    if (!entry.ok) {
      warnings.push(`${entry.label}: ${entry.error}`);
      continue;
    }
    const label = entry.label;
    for (const tool of entry.tools as McpTool[]) {
      if (definitions.length >= maxTools) {
        warnings.push(`${label}: tool limit reached (${maxTools}).`);
        break;
      }
      const originalName = typeof tool.name === "string" ? tool.name.trim() : "";
      if (!originalName) continue;
      const name = uniqueToolName(originalName, label, taken);
      taken.add(name);
      const description =
        typeof tool.description === "string" && tool.description.trim()
          ? tool.description.trim()
          : `MCP tool "${originalName}" on ${label}.`;
      definitions.push({
        name,
        description,
        inputSchema: normalizeInputSchema(tool.inputSchema),
        server: label,
        originalName,
      });
      byName.set(name, { server: entry.server, originalName });
    }
  }

  let callCount = 0;

  async function callTool(name: string, args: unknown): Promise<string> {
    const toolName = typeof name === "string" ? name.trim() : "";
    const target = toolName ? byName.get(toolName) : undefined;
    if (!target) {
      return errorText(`unknown tool "${toolName || "(none)"}".`, maxResultChars);
    }
    if (callCount >= maxToolCalls) {
      return errorText(
        `tool call limit reached (${maxToolCalls}).`,
        maxResultChars,
      );
    }
    callCount += 1;
    const safeArgs = isRecord(args) ? args : {};
    const { connection } = target.server;
    try {
      if (
        connection.askBeforeTools &&
        !(await deps.mayUseTool?.(connection, target.originalName, safeArgs))
      ) {
        return errorText(
          "the owner did not allow this. Do not try it again; go on without it.",
          maxResultChars,
        );
      }
      deps.signal?.throwIfAborted();
      const result = await withTimeout(
        callMcpTool(
          target.server.connection,
          target.originalName,
          safeArgs,
          mcpDepsFor(target.server, deps, callTimeoutMs),
        ),
        callTimeoutMs,
        () =>
          new Error(
            `tool "${toolName}" timed out after ${formatTimeout(callTimeoutMs)}.`,
          ),
      );
      const label = `${serverLabel(target.server.connection)}/${target.originalName}`;
      if (!result.ok) {
        return wrapUntrustedToolOutput({
          source: "mcp",
          label,
          content: result.error || "the tool call failed.",
          maxChars: maxResultChars,
          errorPrefix: "Error: ",
        });
      }
      if (result.isError) {
        return wrapUntrustedToolOutput({
          source: "mcp",
          label,
          content: result.text || "the tool reported an error.",
          maxChars: maxResultChars,
          errorPrefix: "Error: ",
        });
      }
      return wrapUntrustedToolOutput({
        source: "mcp",
        label,
        content:
          result.text && result.text.length > 0 ? result.text : "(no output)",
        maxChars: maxResultChars,
      });
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "the tool call failed.";
      return errorText(message, maxResultChars);
    }
  }

  return { definitions, callTool, warnings };
}
