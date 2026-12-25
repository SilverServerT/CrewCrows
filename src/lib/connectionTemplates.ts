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
 * `exec` names the execution adapter (P2+); probe/fetch-models never
 * implies runnable. MCP templates (`exec: "mcp"`) use a real MCP
 * handshake for Test and list tools; stdio templates store their
 * command line as `stdio://<command>` and run locally in the desktop
 * main process (no shell).
 */

export type TemplateGroup = "network" | "cloud" | "agent" | "mcp" | "custom";

export type TemplateAuth = {
  type: "none" | "bearer" | "apiKey" | "basic";
  /** Prefilled Basic username (OpenCode only). */
  basicUser?: string;
  /** Header name for apiKey auth (default x-api-key; Gemini native uses x-goog-api-key). */
  headerName?: string;
};

export type TemplateKeyLink = {
  /** Button label for this key page link. */
  label: string;
  /** Official https key/token page (opened via user-click only). */
  url: string;
  /** Optional note shown beside/below the link (e.g. scope warning). */
  note?: string;
};

export type ConnectionTemplate = {
  id: string;
  label: string;
  /** Short one-line purpose shown on the provider chooser card. */
  summary: string;
  /** Free-tier note (shown as a FREE badge); omit for paid-only providers. */
  freeNote?: string;
  group: TemplateGroup;
  kind: ConnectionKind;
  defaultUrl?: string;
  urlPlaceholder?: string;
  auth: TemplateAuth;
  probe: { method: "GET" | "POST"; path: string };
  modelsPath?: string;
  exec:
    | "ollama"
    | "openai-compat"
    | "anthropic"
    | "opencode"
    | "claude-code"
    | "mcp"
    | "gemini-image"
    | null;
  /** Override chat path for openai-compat/agent templates whose base isn't .../v1 (e.g. GitHub Models). */
  execPath?: string;
  /** Default (cheapest/free) model prefilled when picking this provider. */
  defaultModel?: string;
  modelHint?: string;
  hint?: string;
  /** Primary official https page where the user creates an API key/token (opened via user-click only). */
  keyUrl?: string;
  /** Label for the primary key-page link; defaults to "Open API key page ↗". */
  keyUrlLabel?: string;
  /** Secondary key-page links shown below the primary link (e.g. GitHub classic vs fine-grained tokens). */
  keyLinks?: TemplateKeyLink[];
};

export const CUSTOM_TEMPLATE_ID = "custom";

export const TEMPLATE_GROUPS: Array<{ id: TemplateGroup; label: string }> = [
  { id: "network", label: "On this network" },
  { id: "cloud", label: "Cloud APIs" },
  { id: "agent", label: "Agents" },
  { id: "mcp", label: "MCP servers" },
  { id: "custom", label: "Custom" },
];

export const CONNECTION_TEMPLATES: ConnectionTemplate[] = [
  // --- On this network -------------------------------------------------
  {
    id: "ollama",
    label: "Ollama",
    summary: "Local models on this device or LAN",
    freeNote: "Free — runs on your own hardware",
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
    summary: "Local models via LM Studio",
    freeNote: "Free — runs on your own hardware",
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
    summary: "Local models via llama.cpp server",
    freeNote: "Free — runs on your own hardware",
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
    summary: "Self-hosted models via vLLM",
    freeNote: "Free — runs on your own hardware",
    group: "network",
    kind: "llm",
    defaultUrl: "http://localhost:8000/v1",
    auth: { type: "none" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    modelHint: "e.g. the served model name",
  },
  {
    id: "comfyui-image",
    label: "ComfyUI image generation",
    summary: "Generate images in chat with local ComfyUI (owner only, free)",
    freeNote: "Free — runs on your own hardware",
    group: "network",
    kind: "image",
    defaultUrl: "http://127.0.0.1:8188",
    auth: { type: "none" },
    probe: { method: "GET", path: "/system_stats" },
    modelsPath: "/models/checkpoints",
    exec: null,
    modelHint: "checkpoint filename (blank = first installed)",
    hint: "Local ComfyUI (default http://127.0.0.1:8188). Free — runs on your own hardware. After saving, use “AI image” in chat. Model = checkpoint filename; leave blank to use the first installed checkpoint (Fetch models lists /models/checkpoints). Uses a standard SDXL/checkpoint txt2img workflow (1024×1024, 28 steps). Owner-only: runs on this device and is never shared with the crew.",
  },
  // --- Cloud APIs --------------------------------------------------------
  {
    id: "openai",
    label: "OpenAI",
    summary: "Hosted OpenAI models",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://api.openai.com/v1",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    modelHint: "e.g. gpt-…",
    hint: "The key stays on this device — it is never included in exports or invites.",
    keyUrl: "https://platform.openai.com/api-keys",
    keyUrlLabel: "Open OpenAI API keys page ↗",
  },
  {
    id: "groq",
    label: "Groq",
    summary: "Fast hosted inference",
    freeNote: "Free plan: ~10 RPM / 100 RPD per model (gpt-oss-120b, qwen3.8-27b)",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://api.groq.com/openai/v1",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    defaultModel: "openai/gpt-oss-20b",
    modelHint: "openai/gpt-oss-20b (free plan · cheapest)",
    hint: "Has a free plan (rate-limited). Free-plan models include openai/gpt-oss-20b (default), openai/gpt-oss-120b and qwen/qwen3.8-27b; gpt-oss-20b is the smallest/cheapest. Key from console.groq.com; stays on this device.",
    keyUrl: "https://console.groq.com/keys",
    keyUrlLabel: "Open Groq API keys page ↗",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    summary: "Many hosted models, one key",
    freeNote: "Free :free models — 20 RPM, 50 req/day (1,000/day after 10 credits)",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://openrouter.ai/api/v1",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    defaultModel: "openrouter/free",
    modelHint: "openrouter/free (free router) or any :free model",
    hint: "Free option: openrouter/free (auto-routes among the free models; default) or any model id ending in :free. Free-model limits: 20 req/min, 50 req/day with under 10 credits purchased (1,000/day after). Key stays on this device.",
    keyUrl: "https://openrouter.ai/keys",
    keyUrlLabel: "Open OpenRouter keys page ↗",
  },
  {
    id: "together",
    label: "Together",
    summary: "Hosted open models",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://api.together.xyz/v1",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    modelHint: "e.g. provider/model",
    hint: "The key stays on this device — it is never included in exports or invites.",
    keyUrl: "https://api.together.xyz/settings/api-keys",
    keyUrlLabel: "Open Together API keys page ↗",
  },
  {
    id: "nvidia",
    label: "NVIDIA (API Catalog / NIM)",
    summary: "Hosted NVIDIA NIM models (OpenAI-compatible)",
    freeNote: "Free trial endpoints · ~40 req/min; NVIDIA logs trial prompts",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://integrate.api.nvidia.com/v1",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    defaultModel: "nvidia/nemotron-3.5-lightning-30b-a3b",
    modelHint: "e.g. nvidia/nemotron-3.5-lightning-30b-a3b or qwen/qwen4-35b-a3b",
    hint: "Get an nvapi- key from build.nvidia.com. Trial use is free but rate-limited, and NVIDIA logs trial prompts: don't send private files. Test can't check the key, because NVIDIA's model list is public; ask the agent something to be sure. Key stays on this device.",
    keyUrl: "https://build.nvidia.com/settings/api-keys",
    keyUrlLabel: "Open NVIDIA API keys page ↗",
  },
  {
    id: "gemini",
    label: "Gemini (OpenAI-compatible)",
    summary: "Google Gemini via compatible API",
    freeNote: "Free tier on select text models (quota varies by model/account)",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/v1beta/openai/models" },
    modelsPath: "/v1beta/openai/models",
    exec: "openai-compat",
    defaultModel: "gemini-3.1-flash-lite",
    modelHint: "gemini-3.1-flash-lite (free tier · cheapest)",
    hint: "Uses a Google AI Studio API key as a Bearer token. Free tier exists on some text models (check AI Studio limits); image models are paid only. Default: gemini-3.1-flash-lite (free tier, cheapest paid rate among free Gemini text models).",
    keyUrl: "https://aistudio.google.com/apikey",
    keyUrlLabel: "Open Google AI Studio key page ↗",
  },
  {
    id: "mistral",
    label: "Mistral AI",
    summary: "Free Experiment tier (rate-limited)",
    freeNote: "Free Experiment plan: rate-limited; requests may train Mistral models",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://api.mistral.ai/v1",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "openai-compat",
    defaultModel: "mistral-5-nano",
    modelHint: "mistral-5-nano (free plan · cheapest)",
    hint: "Has a free Experiment/Free plan (rate-limited; prompts may be used for training — check the limits in your Mistral workspace). Default: mistral-5-nano (newest cheap model; Mistral 5 Flash is also on the free plan). API key from console.mistral.ai; stays on this device.",
    keyUrl: "https://console.mistral.ai/api-keys",
    keyUrlLabel: "Open Mistral API keys page ↗",
  },
  {
    id: "cloudflare-ai",
    label: "Cloudflare Workers AI",
    summary: "Free daily allocation (10k neurons/day)",
    freeNote: "Free: 10,000 neurons/day (some models need paid plan)",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID",
    urlPlaceholder: "https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/ai/models/search" },
    modelsPath: "/ai/models/search",
    exec: "openai-compat",
    execPath: "/ai/v1/chat/completions",
    defaultModel: "@cf/ibm-granite/granite-4.0-h-micro",
    modelHint: "@cf/ibm-granite/granite-4.0-h-micro (cheapest free pool)",
    hint: "Replace YOUR_ACCOUNT_ID with your Cloudflare account id (Workers & Pages dashboard); key is a Cloudflare API token with Workers AI permission. Test and Fetch models use /ai/models/search; chat calls /ai/v1/chat/completions automatically. Default: @cf/ibm-granite/granite-4.0-h-micro (cheapest per neuron; llama-3.1-8b-fp8-fast is a stronger option). Free allocation: 10,000 neurons/day (00:00 UTC reset); some frontier models require a paid plan.",
    keyUrl: "https://dash.cloudflare.com/profile/api-tokens",
    keyUrlLabel: "Open Cloudflare API tokens page ↗",
  },
  {
    id: "gemini-image",
    label: "Gemini image generation",
    summary: "Generate images in chat with Gemini (owner only)",
    group: "cloud",
    kind: "image",
    defaultUrl: "https://generativelanguage.googleapis.com",
    auth: { type: "apiKey", headerName: "x-goog-api-key" },
    probe: { method: "GET", path: "/v1beta/models" },
    modelsPath: "/v1beta/models",
    exec: "gemini-image",
    defaultModel: "gemini-3.1-flash-lite-image",
    modelHint: "gemini-3.1-flash-lite-image (cheapest paid image)",
    hint: "Uses a Google AI Studio API key (sent as x-goog-api-key). Paid only: Gemini image models have no free API tier (roughly $0.03–0.15 per image depending on model/resolution). Owner-only: runs on this device with your key and is never shared with the crew. After saving, use “AI image” in chat.",
    keyUrl: "https://aistudio.google.com/apikey",
    keyUrlLabel: "Open Google AI Studio key page ↗",
  },
  {
    id: "cloudflare-image",
    label: "Cloudflare image generation",
    summary: "Generate images in chat with Cloudflare Workers AI (free pool)",
    freeNote:
      "Free: 10,000 neurons/day (flux-1-schnell etc.; paid plan needed for some models)",
    group: "cloud",
    kind: "image",
    defaultUrl:
      "https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID",
    urlPlaceholder:
      "https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>",
    auth: { type: "bearer" },
    probe: { method: "GET", path: "/ai/models/search" },
    modelsPath: "/ai/models/search",
    // Image providers are dispatched by templateId (imageGen/AppShell),
    // not through the chat execution adapters (see agentRunner.ts).
    exec: null,
    defaultModel: "@cf/black-forest-labs/flux-1-schnell",
    modelHint: "@cf/black-forest-labs/flux-1-schnell (cheapest image)",
    hint: "Replace YOUR_ACCOUNT_ID with your Cloudflare account id (Workers & Pages dashboard); key is a Cloudflare API token with Workers AI permission. Fetch models uses /ai/models/search to list models; chat calls /ai/run/<model> automatically. Free allocation: 10,000 neurons/day (00:00 UTC reset); some models require a paid plan. Owner-only: runs on this device with your key and is never shared with the crew.",
    keyUrl: "https://dash.cloudflare.com/profile/api-tokens",
    keyUrlLabel: "Open Cloudflare API tokens page ↗",
  },
  {
    id: "free-voice",
    label: "Free voice",
    summary: "English speech made on this computer, no key",
    freeNote: "No account, key or usage limits.",
    group: "network",
    kind: "tts",
    defaultUrl: "free-voice://local",
    auth: { type: "none" },
    probe: { method: "GET", path: "" },
    exec: null,
    defaultModel: "easton",
  },
  {
    id: "elevenlabs",
    label: "ElevenLabs",
    summary: "Text-to-speech voices in chat (owner only)",
    group: "cloud",
    kind: "tts",
    defaultUrl: "https://api.elevenlabs.io",
    auth: { type: "apiKey", headerName: "xi-api-key" },
    probe: { method: "GET", path: "/v1/voices" },
    modelsPath: "/v1/voices",
    // TTS providers are dispatched by templateId (useChatTts), not by
    // the shared-agent execution adapters.
    exec: null,
    defaultModel: "21m00Tcm4TlvDq8ikWAM",
    modelHint: "voice ID (Fetch models lists your voices)",
    hint: "ElevenLabs text-to-speech (key sent as xi-api-key). Paid API usage. Owner-only: the key stays on this device and is never shared with the crew or included in exports. After saving, click the speaker on a chat message to hear it. Model = voice ID; leave the default (Rachel) or pick one with Fetch models.",
    keyUrl: "https://elevenlabs.io/app/settings/api-keys",
    keyUrlLabel: "Open ElevenLabs API keys page ↗",
  },
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    summary: "Claude models (Anthropic API)",
    group: "cloud",
    kind: "llm",
    defaultUrl: "https://api.anthropic.com/v1",
    auth: { type: "apiKey" },
    probe: { method: "GET", path: "/v1/models" },
    modelsPath: "/v1/models",
    exec: "anthropic",
    modelHint: "e.g. claude-…",
    hint: "Sent as the x-api-key header (with anthropic-version). The key stays on this device. Usable for shared agents.",
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyUrlLabel: "Open Anthropic API keys page ↗",
  },
  // --- Agents ------------------------------------------------------------
  {
    id: "opencode",
    label: "OpenCode server",
    summary: "Coding agent server",
    group: "agent",
    kind: "agent",
    defaultUrl: "http://localhost:4096",
    urlPlaceholder: "http://192.168.1.…:4096",
    auth: { type: "basic", basicUser: "opencode" },
    probe: { method: "GET", path: "/api/info" },
    exec: "opencode",
    hint: "Basic auth: user “opencode”, password = the server password. It answers only you: its own tools can change files and run commands, so it can’t be shared. It uses only those tools, not the MCP servers you add in Crew.",
  },
  {
    id: "claude-code",
    label: "Claude Code",
    summary: "Your own Claude Code, read-only, only you can ask",
    group: "agent",
    kind: "agent",
    defaultUrl: "claude-code://local",
    auth: { type: "none" },
    probe: { method: "GET", path: "" },
    exec: "claude-code",
    modelHint: "optional, e.g. sonnet",
  },
  // --- MCP servers -------------------------------------------------------
  {
    id: "context7",
    label: "Context7 (MCP)",
    summary: "Documentation lookup tools",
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
    summary: "Any Streamable HTTP MCP server",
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
    summary: "Issues, PRs, code search",
    group: "mcp",
    kind: "mcp",
    defaultUrl: "https://api.githubcopilot.com/mcp/",
    auth: { type: "bearer" },
    probe: { method: "POST", path: "" },
    exec: "mcp",
    hint: "GitHub's hosted MCP server: issues, pull requests, code search and more. Recommended: a fine-grained token with “Only select repositories” for limited repo access — Metadata: Read (mandatory), Contents: Read and write for clone/push (Read-only for read-only), Pull requests/Issues: Read and write only if your MCP tools need them. A classic token (repo, read:org, read:user) grants broad account access across all repos. CrewCrows never stores git credentials — clones and pushes use your system git/SSH. Test lists the tools.",
    keyUrl: "https://github.com/settings/personal-access-tokens/new",
    keyUrlLabel: "Open GitHub fine-grained token page (repo-scoped) ↗",
    keyLinks: [
      {
        label:
          "Open GitHub classic token page (broad account access, prefilled scopes) ↗",
        url: "https://github.com/settings/tokens/new?scopes=repo,read:org,read:user&description=CrewCrows%20MCP",
        note: "Classic repo scope covers all your repositories — prefer a fine-grained token for repo-limited access.",
      },
    ],
  },
  {
    id: "mcp-stdio",
    label: "MCP server (stdio, local)",
    summary: "Local command-line MCP server",
    group: "mcp",
    kind: "mcp",
    urlPlaceholder: "stdio://npx -y @modelcontextprotocol/server-everything",
    auth: { type: "none" },
    probe: { method: "POST", path: "" },
    exec: "mcp",
    hint: "Runs a local command on this device (desktop app only; no shell). Enter the command after stdio:// — Test starts it once, lists its tools, then stops it.",
  },
  // --- Custom --------------------------------------------------------------
  {
    id: CUSTOM_TEMPLATE_ID,
    label: "Custom / other",
    summary: "Any HTTP, WS, or custom endpoint",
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

function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Auth headers for a template + secret. Anthropic's apiKey template
 * also carries `anthropic-version` (required by GET /v1/models).
 * No secret → no credential header (Anthropic version still sent;
 * harmless and keeps the probe shape honest). Shared by HTTP probes,
 * model fetches, and the MCP client.
 */
export function connectionAuthHeaders(
  template: ConnectionTemplate,
  secret?: string,
  username?: string,
): Record<string, string> {
  const value = typeof secret === "string" ? secret.trim() : "";
  const headers: Record<string, string> = {};
  if (template.id === "anthropic") {
    headers["anthropic-version"] = "2023-06-01";
  }
  if (!value) return headers;
  switch (template.auth.type) {
    case "bearer":
      headers.Authorization = `Bearer ${value}`;
      break;
    case "apiKey":
      headers[template.auth.headerName?.trim() || "x-api-key"] = value;
      break;
    case "basic": {
      const user =
        (typeof username === "string" ? username.trim() : "") ||
        template.auth.basicUser ||
        "opencode";
      headers.Authorization = `Basic ${base64Utf8(`${user}:${value}`)}`;
      break;
    }
    default:
      break;
  }
  return headers;
}

/** Providers whose text connection can also make pictures. */
export function offersPictureModel(templateId: string | undefined): boolean {
  return templateId === "gemini" || templateId === "cloudflare-ai";
}
