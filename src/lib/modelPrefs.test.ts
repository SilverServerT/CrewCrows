import { describe, expect, it } from "vitest";
import {
  classifyModelFree,
  filterModelOptions,
  isModelFavorite,
  loadCachedModelOptions,
  loadFreeOnly,
  loadModelFavorites,
  modelCacheSignature,
  saveCachedModelOptions,
  saveFreeOnly,
  saveModelFavorites,
  toggleModelFavorite,
  type PrefStorage,
} from "./modelPrefs";

function fakeStorage(initial: Record<string, string> = {}): PrefStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

describe("free-only preference", () => {
  it("defaults off and round-trips on/off", () => {
    const s = fakeStorage();
    expect(loadFreeOnly(s)).toBe(false);
    saveFreeOnly(true, s);
    expect(loadFreeOnly(s)).toBe(true);
    saveFreeOnly(false, s);
    expect(loadFreeOnly(s)).toBe(false);
    expect(loadFreeOnly(null)).toBe(false);
  });

  it("classifies free models per provider", () => {
    expect(classifyModelFree("openai/gpt-oss-120b", "ollama")).toBe("free");
    expect(classifyModelFree("openrouter/free", "openrouter")).toBe("free");
    expect(classifyModelFree("meta-llama/llama-3.3:free", "openrouter")).toBe("free");
    expect(classifyModelFree("openai/gpt-4o", "openrouter")).toBe("paid");
    expect(classifyModelFree("@cf/meta/llama-3.1-8b-instruct", "cloudflare-ai")).toBe("free");
    expect(classifyModelFree("@cf/zai-org/glm-5.2", "cloudflare-ai")).toBe("paid");
    expect(classifyModelFree("@cf/black-forest-labs/flux-1-schnell", "cloudflare-image")).toBe("free");
    expect(classifyModelFree("gemini-3.1-flash", "gemini")).toBe("unknown");
    expect(classifyModelFree("some-model:free", "gemini")).toBe("free");
  });

  it("filter hides paid models only when free-only is on", () => {
    const options = [
      { id: "a:free", free: "free" as const },
      { id: "b", free: "paid" as const },
      { id: "c", free: "unknown" as const },
    ];
    expect(filterModelOptions(options, false)).toHaveLength(3);
    expect(filterModelOptions(options, true).map((o) => o.id)).toEqual(["a:free", "c"]);
  });
});

describe("model favorites", () => {
  it("toggles, dedupes case-insensitively and persists", () => {
    const s = fakeStorage();
    let favs = loadModelFavorites(s);
    favs = toggleModelFavorite(favs, "conn1", "qwen3.5:9b");
    expect(isModelFavorite(favs, "conn1", "QWEN3.5:9B")).toBe(true);
    favs = toggleModelFavorite(favs, "conn1", " qwen3.5:9b ");
    expect(isModelFavorite(favs, "conn1", "qwen3.5:9b")).toBe(false);
    expect(favs.conn1).toBeUndefined();
    favs = toggleModelFavorite(favs, "conn1", "a");
    favs = toggleModelFavorite(favs, "conn2", "b");
    saveModelFavorites(favs, s);
    expect(loadModelFavorites(s)).toEqual({ conn1: ["a"], conn2: ["b"] });
  });
});

describe("model list cache", () => {
  it("returns fresh cached options and expires after the TTL", () => {
    const s = fakeStorage();
    const sig = modelCacheSignature({ url: "http://x", templateId: "ollama" }, false);
    const options = [{ id: "a", free: "free" as const }, { id: "b", free: "unknown" as const }];
    saveCachedModelOptions("c1", sig, options, s, 1000);
    expect(loadCachedModelOptions("c1", sig, s, 1000 + 1000)).toEqual({ options, ts: 1000 });
    expect(loadCachedModelOptions("c1", sig, s, 1000 + 24 * 60 * 60_000 + 1)).toBeNull();
  });

  it("invalidates on signature change and handles missing entries", () => {
    const s = fakeStorage();
    const sig = modelCacheSignature({ url: "http://x", templateId: "ollama" }, false);
    saveCachedModelOptions("c1", sig, [{ id: "a", free: "free" }], s, 1000);
    expect(
      loadCachedModelOptions("c1", modelCacheSignature({ url: "http://y", templateId: "ollama" }, false), s, 1000),
    ).toBeNull();
    expect(
      loadCachedModelOptions("c1", modelCacheSignature({ url: "http://x", templateId: "ollama" }, true), s, 1000),
    ).toBeNull();
    expect(loadCachedModelOptions("missing", sig, s, 1000)).toBeNull();
  });
});
