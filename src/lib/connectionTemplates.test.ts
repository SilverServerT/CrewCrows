import { describe, expect, it } from "vitest";
import {
  CONNECTION_TEMPLATES,
  CUSTOM_TEMPLATE_ID,
  templateById,
} from "./connectionTemplates";
import { CONNECTION_KINDS } from "./connections";

describe("connection template catalog", () => {
  it("has unique slug ids and sane probe definitions", () => {
    const ids = CONNECTION_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of CONNECTION_TEMPLATES) {
      expect(t.id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
      expect(t.label.trim()).not.toBe("");
      expect(t.summary.trim()).not.toBe("");
      expect(CONNECTION_KINDS).toContain(t.kind);
      expect(["GET", "POST"]).toContain(t.probe.method);
      expect(t.probe.path === "" || t.probe.path.startsWith("/")).toBe(true);
      expect(["none", "bearer", "apiKey", "basic"]).toContain(t.auth.type);
      expect(
        t.exec === null ||
          ["ollama", "openai-compat", "anthropic", "opencode", "mcp", "gemini-image"].includes(
            t.exec,
          ),
      ).toBe(true);
    }
  });

  it("covers the catalog (22 templates)", () => {
    expect(CONNECTION_TEMPLATES).toHaveLength(22);
    const byId = new Map(CONNECTION_TEMPLATES.map((t) => [t.id, t]));
    expect(byId.get("ollama")?.defaultUrl).toBe("http://localhost:11434");
    expect(byId.get("lm-studio")?.defaultUrl).toBe("http://localhost:1234/v1");
    expect(byId.get("llama-cpp")?.defaultUrl).toBe("http://localhost:8080/v1");
    expect(byId.get("vllm")?.defaultUrl).toBe("http://localhost:8000/v1");
    expect(byId.get("openai")?.defaultUrl).toBe("https://api.openai.com/v1");
    expect(byId.get("groq")?.defaultUrl).toBe("https://api.groq.com/openai/v1");
    expect(byId.get("openrouter")?.defaultUrl).toBe(
      "https://openrouter.ai/api/v1",
    );
    expect(byId.get("together")?.defaultUrl).toBe(
      "https://api.together.xyz/v1",
    );
    expect(byId.get("gemini")?.defaultUrl).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai",
    );
    expect(byId.get("mistral")?.defaultUrl).toBe("https://api.mistral.ai/v1");
    expect(byId.get("cloudflare-ai")?.defaultUrl).toContain(
      "api.cloudflare.com/client/v4/accounts/",
    );
    expect(byId.get("github-mcp")?.defaultUrl).toBe(
      "https://api.githubcopilot.com/mcp/",
    );
    expect(byId.get("gemini-image")?.defaultUrl).toBe(
      "https://generativelanguage.googleapis.com",
    );
    expect(byId.get("cloudflare-image")?.defaultUrl).toContain(
      "api.cloudflare.com/client/v4/accounts/",
    );
    expect(byId.get("comfyui-image")?.defaultUrl).toBe(
      "http://127.0.0.1:8188",
    );
    expect(byId.get("elevenlabs")?.defaultUrl).toBe(
      "https://api.elevenlabs.io",
    );
    expect(byId.get("anthropic")?.defaultUrl).toBe(
      "https://api.anthropic.com/v1",
    );
    expect(byId.get("opencode")?.defaultUrl).toBe("http://localhost:4096");
    expect(byId.get("opencode")?.kind).toBe("agent");
    expect(byId.get("context7")?.defaultUrl).toBe(
      "https://mcp.context7.com/mcp",
    );
    expect(byId.get("mcp-generic")?.defaultUrl).toBe(
      "http://localhost:8080/mcp",
    );
    expect(byId.get("mcp-stdio")?.urlPlaceholder).toBe(
      "stdio://npx -y @modelcontextprotocol/server-everything",
    );
    expect(byId.get(CUSTOM_TEMPLATE_ID)?.exec).toBeNull();
  });

  it("assigns the expected auth + exec per provider", () => {
    expect(templateById("ollama")).toMatchObject({
      auth: { type: "none" },
      exec: "ollama",
      modelsPath: "/api/tags",
    });
    expect(templateById("openai")).toMatchObject({
      auth: { type: "bearer" },
      exec: "openai-compat",
    });
    expect(templateById("anthropic")).toMatchObject({
      auth: { type: "apiKey" },
      exec: "anthropic",
    });
    expect(templateById("elevenlabs")).toMatchObject({
      auth: { type: "apiKey", headerName: "xi-api-key" },
      kind: "tts",
      group: "cloud",
      exec: null,
      modelsPath: "/v1/voices",
      probe: { method: "GET", path: "/v1/voices" },
    });
    expect(templateById("opencode")).toMatchObject({
      auth: { type: "basic", basicUser: "opencode" },
      exec: "opencode",
    });
    // Context7 needs no key; its probe is a POST initialize ping.
    expect(templateById("context7")).toMatchObject({
      auth: { type: "none" },
      exec: "mcp",
      probe: { method: "POST", path: "" },
    });
    expect(templateById("mcp-generic")?.probe.method).toBe("POST");
    expect(templateById("mistral")).toMatchObject({
      auth: { type: "bearer" },
      exec: "openai-compat",
      modelsPath: "/v1/models",
    });
    expect(templateById("cloudflare-ai")).toMatchObject({
      auth: { type: "bearer" },
      exec: "openai-compat",
      execPath: "/ai/v1/chat/completions",
      modelsPath: "/ai/models/search",
      probe: { method: "GET", path: "/ai/models/search" },
    });
    expect(templateById("cloudflare-image")).toMatchObject({
      auth: { type: "bearer" },
      kind: "image",
      group: "cloud",
      exec: null,
      modelsPath: "/ai/models/search",
      probe: { method: "GET", path: "/ai/models/search" },
    });
    expect(templateById("cloudflare-image")?.freeNote).toBeTruthy();
    expect(templateById("cloudflare-image")?.modelHint).toContain(
      "@cf/black-forest-labs/flux-1-schnell",
    );
    expect(templateById("comfyui-image")).toMatchObject({
      auth: { type: "none" },
      kind: "image",
      group: "network",
      exec: null,
      modelsPath: "/models/checkpoints",
      probe: { method: "GET", path: "/system_stats" },
    });
    expect(templateById("comfyui-image")?.freeNote).toBeTruthy();
    expect(templateById("github-models")).toBeNull();
    expect(templateById("groq")?.freeNote).toBeTruthy();
    expect(templateById("openrouter")?.freeNote).toBeTruthy();
    expect(templateById("mistral")?.freeNote).toBeTruthy();
    expect(templateById("ollama")?.freeNote).toBeTruthy();
    expect(templateById("github-mcp")).toMatchObject({
      auth: { type: "bearer" },
      exec: "mcp",
      probe: { method: "POST", path: "" },
    });
    expect(templateById("mcp-stdio")).toMatchObject({
      auth: { type: "none" },
      kind: "mcp",
      group: "mcp",
      exec: "mcp",
      probe: { method: "POST", path: "" },
    });
    expect(templateById("ollama")?.summary).toBeTruthy();
    expect(templateById("gemini")?.defaultModel).toBe("gemini-3.1-flash-lite");
    expect(templateById("groq")?.defaultModel).toBe("openai/gpt-oss-20b");
    expect(templateById("openrouter")?.defaultModel).toBe("openrouter/free");
    expect(templateById("mistral")?.defaultModel).toBe("mistral-5-nano");
    expect(templateById("cloudflare-ai")?.defaultModel).toBe(
      "@cf/ibm-granite/granite-4.0-h-micro",
    );
    expect(templateById("gemini-image")?.defaultModel).toBe(
      "gemini-3.1-flash-lite-image",
    );
    expect(templateById("cloudflare-image")?.defaultModel).toBe(
      "@cf/black-forest-labs/flux-1-schnell",
    );
    expect(templateById("github-mcp")?.summary).toContain("Issues");
  });

  it("templateById resolves known ids and nulls unknowns", () => {
    expect(templateById("ollama")?.label).toBe("Ollama");
    expect(templateById("nope")).toBeNull();
    expect(templateById(undefined)).toBeNull();
    expect(templateById(null)).toBeNull();
    expect(templateById("")).toBeNull();
  });
});
