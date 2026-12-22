import { describe, expect, it } from "vitest";
import {
  freeComfyModels,
  freeOllamaModels,
  localGpuBackend,
  prepareLocalGpuFor,
} from "./localGpu";
import type { ConnectionEntry, NetFetchArgs } from "./connections";

const conns: ConnectionEntry[] = [
  {
    id: "o1",
    name: "Ollama12gb",
    kind: "llm",
    url: "http://localhost:11434/",
    templateId: "ollama",
  },
  {
    id: "o2",
    name: "OllamaLAN",
    kind: "llm",
    url: "http://192.168.178.60:11434",
    templateId: "ollama",
  },
  {
    id: "c1",
    name: "ComfyUI Local",
    kind: "image",
    url: "http://127.0.0.1:8188",
    templateId: "comfyui-image",
  },
  {
    id: "g1",
    name: "Gemini",
    kind: "image",
    url: "https://generativelanguage.googleapis.com",
    templateId: "gemini-image",
  },
];

describe("localGpuBackend", () => {
  it("recognises loopback Ollama and ComfyUI only (LAN/cloud untouched)", () => {
    expect(localGpuBackend(conns[0]!)).toBe("ollama");
    expect(localGpuBackend(conns[1]!)).toBeNull();
    expect(localGpuBackend(conns[2]!)).toBe("comfyui");
    expect(localGpuBackend(conns[3]!)).toBeNull();
  });
});

describe("GPU coordination", () => {
  it("evicts loaded Ollama models before ComfyUI loads", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const netFetchFn = async (args: NetFetchArgs) => {
      calls.push({ url: args.url, method: args.method, body: args.body });
      if (args.url.endsWith("/api/ps")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            models: [{ name: "qwen3.5:9b" }, { model: "qwen3:8b" }],
          }),
        };
      }
      if (args.url.endsWith("/api/generate")) {
        return { status: 200, bodyText: JSON.stringify({ done: true }) };
      }
      throw new Error("unexpected " + args.url);
    };
    const freed = await prepareLocalGpuFor(conns[2]!, conns, { netFetchFn });
    expect(freed).toEqual([
      "http://localhost:11434|qwen3.5:9b",
      "http://localhost:11434|qwen3:8b",
    ]);
    // LAN Ollama is not touched.
    expect(calls.some((c) => c.url.includes("192.168.178.60"))).toBe(false);
    const unloads = calls.filter((c) => c.url.endsWith("/api/generate"));
    expect(unloads).toHaveLength(2);
    expect(JSON.parse(unloads[0]!.body || "{}")).toMatchObject({
      model: "qwen3.5:9b",
      keep_alive: 0,
    });
  });

  it("frees ComfyUI models before Ollama loads", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const netFetchFn = async (args: NetFetchArgs) => {
      calls.push({ url: args.url, method: args.method, body: args.body });
      return { status: 200, bodyText: "{}" };
    };
    const freed = await prepareLocalGpuFor(conns[0]!, conns, { netFetchFn });
    expect(freed).toEqual(["http://127.0.0.1:8188"]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "http://127.0.0.1:8188/free",
      method: "POST",
    });
    expect(JSON.parse(calls[0]!.body || "{}")).toEqual({
      unload_models: true,
      free_memory: true,
    });
  });

  it("is best-effort and returns empty when unreachable", async () => {
    const netFetchFn = async () => {
      throw new Error("network");
    };
    expect(await freeOllamaModels(conns, { netFetchFn })).toEqual([]);
    expect(await freeComfyModels(conns, { netFetchFn })).toEqual([]);
  });
});
