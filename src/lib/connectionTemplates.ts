import type { ConnectionKind } from "./connections";

/**
 * Provider template catalog for the Connections form: picking a
 * template prefills name/kind/URL/auth and tells probe/fetch-models
 * exactly which path + headers to use. Pure data — no secrets, no
 * network. Probe paths are absolute-from-origin style ("/v1/models")
 * and {@link joinUrlPath} in connections.ts de-duplicates a base that
 * already ends in that prefix (e.g. a base of ".../v1" + "/v1/models"
 * probes ".../v1/models", never ".../v1/v1/models").
 *
 * `exec` names the future execution adapter (P2+); in P1 every
 * template is probe/fetch-models only — no template implies runnable.
 */

export type TemplateGroup = "network" | "cloud" | "agent" | "mcp" | "custom";

export type TemplateAuth = {
  type: "none" | "bearer" | "apiKey" | "basic";
  /** Prefilled Basic username (OpenCode only). */
  basicUser?: string;
};

export type ConnectionTemplate = {
  id: string;
  label: string;
  group: TemplateGroup;
  kind: ConnectionKind;
  defaultUrl?: string;
  urlPlaceholder?: string;
  auth: TemplateAuth;
  probe: { method: "GET" | "POST"; path: string };
  modelsPath?: string;
  exec: "ollama" | "openai-compat" | "anthropic" | "opencode" | "mcp" | null;
  /** Override chat path for openai-compat/agent templates whose base isn't .../v1 (e.g. GitHub Models). */
  execPath?: string;
  modelHint?: string;
  hint?: string;
};

export const CUSTOM_TEMPLATE_ID = "custom";

export const TEMPLATE_GROUPS: Array<{ id: TemplateGroup; label: string }> = [
  { id: "network", label: "On this network" },
  { id: "cloud", label: "Cloud APIs" },
  { id: "agent", label: "Agents" },
  { id: "mcp", label: "MCP servers" },
];

export const CONNECTION_TEMPLATES: ConnectionTemplate[] = [
  // --- On this network -------------------------------------------------
  {
    id: "ollama",
    label: "Ollama",
    group: "network",
    kind: "llm",
    defaultUrl: "http://localhost:11434",
    auth: { type: "none" },
    probe: { method: "GET", path: "/api/tags" },
    modelsPath: "/api/tags",
    exec: "ollama",
    modelHint: "e.g. qwen3:8b",
  },
  {
    id: "lm-studio",
    label: "LM Studio",
    group: "network",
    kind: "llm",
    defaultUrl: "http://localhost:1234/v1",
    auth: { type: "none" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    modelHint: "e.g. the loaded model id",
    hint: "LM Studio ships with CORS off and binds 127.0.0.1 — enable CORS in its server settings if Test can't reach it.",
  },
  {
    id: "llama-cpp",
    label: "llama.cpp",
    group: "network",
    kind: "llm",
    defaultUrl: "http://localhost:8080/v1",
    auth: { type: "none" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    modelHint: "e.g. org/model",
  },
  {
    id: "vllm",
    label: "vLLM",
    group: "network",
    kind: "llm",
    defaultUrl: "http://localhost:8000/v1",
    auth: { type: "none" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    modelHint: "e.g. the served model name",
  },
  // --- Cloud APIs --------------------------------------------------------
  {
    id: "openai",
    label: "OpenAI",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://api.openai.com/v1",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    modelHint: "e.g. gpt-…",
    hint: "The key stays on this device — it is never included in exports or invites.",
  },
  {
    id: "groq",
    label: "Groq",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://api.groq.com/openai/v1",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    modelHint: "e.g. llama-…",
    hint: "The key stays on this device — it is never included in exports or invites.",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://openrouter.ai/api/v1",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    modelHint: "e.g. provider/model",
    hint: "The key stays on this device — it is never included in exports or invites.",
  },
  {
    id: "together",
    label: "Together",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://api.together.xyz/v1",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    modelHint: "e.g. provider/model",
    hint: "The key stays on this device — it is never included in exports or invites.",
  },
  {
    id: "gemini",
    label: "Gemini (OpenAI-compatible)",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/v1beta/openai/models" },
    modelsPath: "/v1beta/openai/models",
    exec: "openai-compat",
    modelHint: "e.g. gemini-…",
    hint: "Uses the Gemini API key as a Bearer token. The key stays on this device.",
  },
  {
    id: "github-models",
    label: "GitHub Models",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://models.github.ai",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/catalog/models" },
    modelsPath: "/catalog/models",
    exec: "openai-compat",
    execPath: "/inference/chat/completions",
    modelHint: "e.g. openai/gpt-4o-mini",
    hint: "Uses a GitHub personal access token (fine-grained: Models → read). Chat runs on GitHub's OpenAI-compatible inference endpoint; the token stays on this device.",
  },
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://api.anthropic.com/v1",
    auth: { type: "apiKey" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "anthropic",
    modelHint: "e.g. claude-…",
    hint: "Sent as the x-api-key header (with anthropic-version). The key stays on this device. Usable for shared agents.",
  },
  // --- Agents ------------------------------------------------------------
  {
    id: "opencode",
    label: "OpenCode server",
    group: "agent",
    kind: "agent",
    defaultUrl: "http://localhost:4096",
    urlPlaceholder: "http://192.168.1.…:4096",
    auth: { type: "basic", basicUser: "opencode" },
    probe: { method: "GET", path: "/api/info" },
    exec: "opencode",
    hint: "Basic auth: user “opencode”, password = the server password. Prefer a server you trust — shared-agent jobs run against it on this device.",
  },
  // --- MCP servers (probe-only in P1) ------------------------------------
  {
    id: "context7",
    label: "Context7 (MCP)",
    group: "mcp",
    kind: "mcp",
    defaultUrl: "https://mcp.context7.com/mcp",
    auth: { type: "none" },
    probe: { method: "POST", path: "" },
    exec: "mcp",
    hint: "No key required. Test performs an MCP handshake and lists the server's tools.",
  },
  {
    id: "mcp-generic",
    label: "MCP server (streamable HTTP)",
    group: "mcp",
    kind: "mcp",
    defaultUrl: "http://localhost:8080/mcp",
    urlPlaceholder: "http://localhost:<port>/mcp",
    auth: { type: "none" },
    probe: { method: "POST", path: "" },
    exec: "mcp",
    hint: "Test performs an MCP handshake to the URL as-is and lists the server's tools.",
  },
  {
    id: "github-mcp",
    label: "GitHub (MCP)",
    group: "mcp",
    kind: "mcp",
    defaultUrl: "https://api.githubcopilot.com/mcp/",
    auth: { type: "bearer" },
    probe: { method: "POST", path: "" },
    exec: "mcp",
    hint: "GitHub's hosted MCP server: issues, pull requests, code search and more. Uses a GitHub personal access token with the scopes your tools need (repo, read:org, …). Test lists the tools.",
  },
  // --- Custom --------------------------------------------------------------
  {
    id: CUSTOM_TEMPLATE_ID,
    label: "Custom / other",
    group: "custom",
    kind: "api",
    auth: { type: "none" },
    probe: { method: "GET", path: "" },
    exec: null,
  },
];

const byId = new Map(CONNECTION_TEMPLATES.map((t) => [t.id, t]));

export function templateById(id?: string | null): ConnectionTemplate | null {
  if (!id) return null;
  return byId.get(id) ?? null;
}
