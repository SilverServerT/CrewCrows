import { describe, expect, it } from "vitest";
import {
  DEFAULT_CLOUDFLARE_IMAGE_MODEL,
  cloudflareImageEndpoint,
  generateCloudflareImage,
  parseCloudflareImageResponse,
  DEFAULT_GEMINI_IMAGE_MODEL,
  geminiImageEndpoint,
  generateGeminiImage,
  parseGeminiImageResponse,
} from "./imageGen";
import type { NetFetchArgs } from "./connections";

const tinyPng = "iVBORw0KGgo=";

describe("geminiImageEndpoint", () => {
  it("builds the native generateContent URL and strips models/", () => {
    expect(
      geminiImageEndpoint("https://generativelanguage.googleapis.com/", "gemini-2.5-flash-image"),
    ).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent",
    );
    expect(
      geminiImageEndpoint("https://generativelanguage.googleapis.com", "models/gemini-2.5-flash-image"),
    ).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent",
    );
    expect(geminiImageEndpoint("https://x", "")).toContain(DEFAULT_GEMINI_IMAGE_MODEL);
  });
});

describe("parseGeminiImageResponse", () => {
  it("extracts inline image data plus text", () => {
    const res = parseGeminiImageResponse(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                { text: "Here you go" },
                { inlineData: { mimeType: "image/png", data: tinyPng } },
              ],
            },
          },
        ],
      }),
    );
    expect(res).toEqual({
      ok: true,
      dataUrl: `data:image/png;base64,${tinyPng}`,
      text: "Here you go",
    });
  });

  it("reports text-only answers honestly", () => {
    const res = parseGeminiImageResponse(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: "I can't draw that" }] } }],
      }),
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("text instead of an image");
  });

  it("handles blocked prompts and garbage", () => {
    expect(
      parseGeminiImageResponse(JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } })).ok,
    ).toBe(false);
    expect(parseGeminiImageResponse("not json").ok).toBe(false);
    expect(parseGeminiImageResponse("{}").ok).toBe(false);
  });
});

describe("generateGeminiImage", () => {
  it("sends the key as x-goog-api-key and requests image modality", async () => {
    const calls: NetFetchArgs[] = [];
    const res = await generateGeminiImage(
      {
        baseUrl: "https://generativelanguage.googleapis.com",
        model: "gemini-2.5-flash-image",
        apiKey: "  secret-key  ",
        prompt: "a crow with headphones",
      },
      {
        netFetchFn: async (args) => {
          calls.push(args);
          return {
            status: 200,
            bodyText: JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ inlineData: { mimeType: "image/png", data: tinyPng } }],
                  },
                },
              ],
            }),
          };
        },
      },
    );
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent",
    );
    expect(calls[0].method).toBe("POST");
    expect(calls[0].headers?.["x-goog-api-key"]).toBe("secret-key");
    expect(calls[0].headers?.Authorization).toBeUndefined();
    const body = JSON.parse(calls[0].body ?? "{}");
    expect(body.generationConfig.responseModalities).toEqual(["TEXT", "IMAGE"]);
    expect(body.contents[0].parts[0].text).toBe("a crow with headphones");
    expect(calls[0].timeoutMs).toBe(120000);
  });

  it("maps HTTP errors and timeouts to fixed messages", async () => {
    const mk = (status: number) =>
      generateGeminiImage(
        { baseUrl: "https://x", apiKey: "k", prompt: "p" },
        { netFetchFn: async () => ({ status, bodyText: "" }) },
      );
    expect((await mk(401)).ok).toBe(false);
    const unauthorized = await mk(403);
    if (!unauthorized.ok) expect(unauthorized.error).toContain("auth rejected");
    const missing = await mk(404);
    if (!missing.ok) expect(missing.error).toContain("model not found");
    const timeout = await generateGeminiImage(
      { baseUrl: "https://x", apiKey: "k", prompt: "p" },
      {
        netFetchFn: async () => {
          throw new Error("net:timeout");
        },
      },
    );
    if (!timeout.ok) expect(timeout.error).toContain("timeout");
  });

  it("refuses empty key or prompt without network", async () => {
    let called = false;
    const res = await generateGeminiImage(
      { baseUrl: "https://x", apiKey: " ", prompt: "p" },
      {
        netFetchFn: async () => {
          called = true;
          return { status: 200, bodyText: "" };
        },
      },
    );
    expect(res.ok).toBe(false);
    expect(called).toBe(false);
  });
});

describe("cloudflareImageEndpoint", () => {
  it("builds /ai/run/<model> from account root and /ai/v1 base", () => {
    expect(
      cloudflareImageEndpoint(
        "https://api.cloudflare.com/client/v4/accounts/ACC123/",
        "@cf/black-forest-labs/flux-1-schnell",
      ),
    ).toBe(
      "https://api.cloudflare.com/client/v4/accounts/ACC123/ai/run/@cf/black-forest-labs/flux-1-schnell",
    );
    expect(
      cloudflareImageEndpoint(
        "https://api.cloudflare.com/client/v4/accounts/ACC123/ai/v1",
        "@cf/black-forest-labs/flux-1-schnell",
      ),
    ).toBe(
      "https://api.cloudflare.com/client/v4/accounts/ACC123/ai/run/@cf/black-forest-labs/flux-1-schnell",
    );
    expect(cloudflareImageEndpoint("https://x/accounts/A", "")).toContain(
      DEFAULT_CLOUDFLARE_IMAGE_MODEL,
    );
  });
});

describe("parseCloudflareImageResponse", () => {
  it("extracts base64 result.image as a JPEG data URL", () => {
    const res = parseCloudflareImageResponse(
      JSON.stringify({ result: { image: tinyPng }, success: true, errors: [] }),
    );
    expect(res).toEqual({
      ok: true,
      dataUrl: `data:image/jpeg;base64,${tinyPng}`,
    });
  });

  it("passes through an existing data URL", () => {
    const dataUrl = "data:image/png;base64,AAAA";
    const res = parseCloudflareImageResponse(
      JSON.stringify({ result: { image: dataUrl }, success: true, errors: [] }),
    );
    expect(res).toEqual({ ok: true, dataUrl });
  });

  it("reports Cloudflare errors and garbage honestly", () => {
    const failed = parseCloudflareImageResponse(
      JSON.stringify({
        success: false,
        errors: [{ code: 9106, message: "Authentication failed" }],
        result: null,
      }),
    );
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error).toContain("Authentication failed");
    expect(
      parseCloudflareImageResponse(JSON.stringify({ success: true, result: {} })).ok,
    ).toBe(false);
    expect(parseCloudflareImageResponse("not json").ok).toBe(false);
    expect(parseCloudflareImageResponse("{}").ok).toBe(false);
  });
});

describe("generateCloudflareImage", () => {
  it("sends bearer token and prompt to /ai/run/<model>", async () => {
    const calls: NetFetchArgs[] = [];
    const res = await generateCloudflareImage(
      {
        baseUrl: "https://api.cloudflare.com/client/v4/accounts/ACC123",
        model: "@cf/black-forest-labs/flux-1-schnell",
        apiKey: "  cf-secret  ",
        prompt: "a crow with headphones",
      },
      {
        netFetchFn: async (args) => {
          calls.push(args);
          return {
            status: 200,
            bodyText: JSON.stringify({
              result: { image: tinyPng },
              success: true,
              errors: [],
            }),
          };
        },
      },
    );
    expect(res).toEqual({
      ok: true,
      dataUrl: `data:image/jpeg;base64,${tinyPng}`,
      });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      "https://api.cloudflare.com/client/v4/accounts/ACC123/ai/run/@cf/black-forest-labs/flux-1-schnell",
    );
    expect(calls[0].method).toBe("POST");
    expect(calls[0].headers?.Authorization).toBe("Bearer cf-secret");
    expect(calls[0].headers?.["content-type"]).toBe("application/json");
    expect(JSON.parse(calls[0].body ?? "{}")).toEqual({
      prompt: "a crow with headphones",
    });
    expect(calls[0].timeoutMs).toBe(120000);
  });

  it("maps HTTP errors, truncation and timeouts to fixed messages", async () => {
    const mk = (status: number) =>
      generateCloudflareImage(
        { baseUrl: "https://x", apiKey: "k", prompt: "p" },
        { netFetchFn: async () => ({ status, bodyText: "" }) },
      );
    const bad = await mk(400);
    if (!bad.ok) expect(bad.error).toContain("HTTP 400");
    const unauthorized = await mk(401);
    if (!unauthorized.ok) expect(unauthorized.error).toContain("auth rejected");
    const missing = await mk(404);
    if (!missing.ok) expect(missing.error).toContain("model not found");
    const limited = await mk(429);
    if (!limited.ok) expect(limited.error).toContain("rate limited");
    const large = await generateCloudflareImage(
      { baseUrl: "https://x", apiKey: "k", prompt: "p" },
      {
        netFetchFn: async () => ({ status: 200, bodyText: "", truncated: true }),
      },
    );
    if (!large.ok) expect(large.error).toContain("too large");
    const timeout = await generateCloudflareImage(
      { baseUrl: "https://x", apiKey: "k", prompt: "p" },
      {
        netFetchFn: async () => {
          throw new Error("net:timeout");
        },
      },
    );
    if (!timeout.ok) expect(timeout.error).toContain("timeout");
  });

  it("refuses empty key or prompt without network", async () => {
    let called = false;
    const netFetchFn = async () => {
      called = true;
      return { status: 200, bodyText: "" };
    };
    expect(
      (await generateCloudflareImage(
        { baseUrl: "https://x", apiKey: " ", prompt: "p" },
        { netFetchFn },
      )).ok,
    ).toBe(false);
    expect(
      (await generateCloudflareImage(
        { baseUrl: "https://x", apiKey: "k", prompt: "  " },
        { netFetchFn },
      )).ok,
    ).toBe(false);
    expect(called).toBe(false);
  });
});
