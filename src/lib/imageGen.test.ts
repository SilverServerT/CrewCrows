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
  buildComfyWorkflow,
  generateComfyImage,
  probeComfyServer,
  warmComfyModel,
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

describe("ComfyUI image generation", () => {
  it("builds a standard txt2img workflow", () => {
    const wf = buildComfyWorkflow({
      model: "jug.safetensors",
      prompt: "a clever crow",
      seed: 42,
    }) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    expect(wf["1"]?.class_type).toBe("CheckpointLoaderSimple");
    expect(wf["1"]?.inputs.ckpt_name).toBe("jug.safetensors");
    expect(wf["2"]?.inputs.text).toBe("a clever crow");
    expect(wf["4"]?.inputs).toMatchObject({ width: 1024, height: 1024, batch_size: 1 });
    expect(wf["5"]?.inputs).toMatchObject({
      seed: 42,
      sampler_name: "dpmpp_2m",
      scheduler: "karras",
      model: ["1", 0],
      positive: ["2", 0],
      negative: ["3", 0],
      latent_image: ["4", 0],
    });
    expect(wf["7"]?.class_type).toBe("SaveImage");
  });

  it("queues, polls history, and fetches the image as base64", async () => {
    const urls: string[] = [];
    const queuedBodies: Record<string, unknown>[] = [];
    const netFetchFn = async (args: NetFetchArgs) => {
      urls.push(args.url);
      if (args.url.endsWith("/models/checkpoints")) {
        return { status: 200, bodyText: JSON.stringify(["jug.safetensors", "other.safetensors"]) };
      }
      if (args.url.endsWith("/prompt")) {
        queuedBodies.push(JSON.parse(args.body || "{}") as Record<string, unknown>);
        return { status: 200, bodyText: JSON.stringify({ prompt_id: "p1" }) };
      }
      if (args.url.includes("/history/p1")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            p1: {
              outputs: { "7": { images: [{ filename: "out.png", subfolder: "", type: "output" }] } },
              status: { status_str: "success", completed: true },
            },
          }),
        };
      }
      if (args.url.includes("/view?")) {
        expect(args.responseType).toBe("base64");
        return { status: 200, bodyText: "", bodyBase64: tinyPng };
      }
      throw new Error("unexpected url " + args.url);
    };
    const res = await generateComfyImage(
      { baseUrl: "http://127.0.0.1:8188", prompt: "a clever crow" },
      { netFetchFn, now: () => 0, sleep: async () => {} },
    );
    expect(res).toEqual({
      ok: true,
      dataUrl: `data:image/png;base64,${tinyPng}`,
      model: "jug.safetensors",
    });
    expect(urls[0]).toContain("/models/checkpoints");
    const wf = queuedBodies[0]?.prompt as Record<string, { inputs: Record<string, unknown> }>;
    expect(wf["1"]?.inputs.ckpt_name).toBe("jug.safetensors");
    expect(urls.at(-1)).toContain("/view?filename=out.png");
  });

  it("reports workflow rejection and timeouts honestly", async () => {
    const bad = await generateComfyImage(
      { baseUrl: "http://127.0.0.1:8188", model: "jug.safetensors", prompt: "x" },
      {
        netFetchFn: async (args) => {
          if (args.url.endsWith("/prompt")) {
            return {
              status: 400,
              bodyText: JSON.stringify({ error: { message: "Checkpoint not found" } }),
            };
          }
          throw new Error("unexpected");
        },
      },
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("Checkpoint not found");

    let clock = 0;
    const slow = await generateComfyImage(
      { baseUrl: "http://127.0.0.1:8188", model: "jug.safetensors", prompt: "x" },
      {
        timeoutMs: 1500,
        pollIntervalMs: 750,
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
        netFetchFn: async (args) => {
          if (args.url.endsWith("/prompt")) {
            return { status: 200, bodyText: JSON.stringify({ prompt_id: "p2" }) };
          }
          if (args.url.includes("/history/p2")) {
            return { status: 200, bodyText: "{}" };
          }
          throw new Error("unexpected");
        },
      },
    );
    expect(slow.ok).toBe(false);
    if (!slow.ok) expect(slow.error).toContain("timeout");
  });

  it("fails clearly when the ComfyUI /view response is truncated", async () => {
    const res = await generateComfyImage(
      { baseUrl: "http://127.0.0.1:8188", model: "jug.safetensors", prompt: "x" },
      {
        now: () => 0,
        sleep: async () => {},
        netFetchFn: async (args) => {
          if (args.url.endsWith("/prompt")) {
            return { status: 200, bodyText: JSON.stringify({ prompt_id: "p3" }) };
          }
          if (args.url.includes("/history/p3")) {
            return {
              status: 200,
              bodyText: JSON.stringify({
                p3: {
                  outputs: {
                    "7": { images: [{ filename: "out.png", subfolder: "", type: "output" }] },
                  },
                  status: { status_str: "success", completed: true },
                },
              }),
            };
          }
          if (args.url.includes("/view?")) {
            return { status: 200, bodyText: "", bodyBase64: tinyPng, truncated: true };
          }
          throw new Error("unexpected url " + args.url);
        },
      },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("too large");
  });
});

describe("ComfyUI reachability probe", () => {
  it("GETs /system_stats and reports unreachable servers", async () => {
    const urls: string[] = [];
    const ok = await probeComfyServer(
      { baseUrl: "http://127.0.0.1:8188/", apiKey: "secret" },
      {
        netFetchFn: async (args) => {
          urls.push(args.url);
          expect(args.method).toBe("GET");
          expect(args.headers?.Authorization).toBe("Bearer secret");
          return { status: 200, bodyText: "{}" };
        },
      },
    );
    expect(ok).toEqual({ ok: true });
    expect(urls).toEqual(["http://127.0.0.1:8188/system_stats"]);
    const down = await probeComfyServer(
      { baseUrl: "http://127.0.0.1:8188" },
      {
        netFetchFn: async () => {
          throw new Error("ECONNREFUSED");
        },
      },
    );
    expect(down.ok).toBe(false);
    if (!down.ok) expect(down.error).toContain("couldn't reach ComfyUI");
  });
});

describe("ComfyUI warm-up / preload", () => {
  it("submits a tiny 64x64 1-step workflow and resolves when loaded", async () => {
    const bodies: Record<string, unknown>[] = [];
    const urls: string[] = [];
    const netFetchFn = async (args: NetFetchArgs) => {
      urls.push(args.url);
      if (args.url.endsWith("/prompt")) {
        bodies.push(JSON.parse(args.body || "{}") as Record<string, unknown>);
        return { status: 200, bodyText: JSON.stringify({ prompt_id: "w1" }) };
      }
      if (args.url.includes("/history/w1")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            w1: { status: { status_str: "success", completed: true } },
          }),
        };
      }
      throw new Error("unexpected " + args.url);
    };
    const res = await warmComfyModel(
      { baseUrl: "http://127.0.0.1:8188", model: "Juggernaut-XL_v9.safetensors" },
      { netFetchFn, now: () => 0, sleep: async () => {} },
    );
    expect(res).toEqual({ ok: true, model: "Juggernaut-XL_v9.safetensors" });
    const wf = bodies[0]?.prompt as Record<string, { inputs: Record<string, unknown> }>;
    expect(wf["1"]?.inputs.ckpt_name).toBe("Juggernaut-XL_v9.safetensors");
    expect(wf["3"]?.inputs).toMatchObject({ width: 64, height: 64, batch_size: 1 });
    expect(wf["4"]?.inputs).toMatchObject({ steps: 1, sampler_name: "euler" });
    expect(urls.some((u) => u.includes("/history/w1"))).toBe(true);
  });

  it("resolves the first checkpoint when model is blank and reports errors", async () => {
    const res = await warmComfyModel(
      { baseUrl: "http://127.0.0.1:8188" },
      {
        netFetchFn: async (args) => {
          if (args.url.endsWith("/models/checkpoints")) {
            return { status: 200, bodyText: JSON.stringify(["first.safetensors"]) };
          }
          if (args.url.endsWith("/prompt")) {
            return { status: 200, bodyText: JSON.stringify({ prompt_id: "w2" }) };
          }
          if (args.url.includes("/history/w2")) {
            return {
              status: 200,
              bodyText: JSON.stringify({
                w2: { status: { status_str: "error", completed: true } },
              }),
            };
          }
          throw new Error("unexpected");
        },
        now: () => 0,
        sleep: async () => {},
      },
    );
    expect(res.ok).toBe(false);
  });
});
