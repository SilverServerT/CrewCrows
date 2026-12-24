import { describe, expect, it } from "vitest";
import {
  clearPictureConsent,
  hasPictureConsent,
  needsPictureConsent,
  pictureCost,
  savePictureConsent,
} from "./pictureCost";

const KEY = "crew.pictures.alwaysOk.v1";

function memory(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(KEY, initial);
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

const broken = {
  getItem: (): string | null => {
    throw new Error("no storage");
  },
  setItem: (): void => {
    throw new Error("full");
  },
};

describe("pictureCost", () => {
  it("is free on your own computer", () => {
    expect(pictureCost("comfyui-image", "any")).toEqual({
      kind: "free",
      label: "Free, on your own computer",
    });
  });

  it.each(["cloudflare-image", "cloudflare-ai"])("knows the daily models of %s", (t) => {
    for (const model of [
      "@cf/black-forest-labs/flux-1-schnell",
      "@cf/black-forest-labs/flux-2-klein-4b",
    ]) {
      expect(pictureCost(t, model)).toEqual({
        kind: "daily",
        label: "Free daily amount, shared with text",
      });
    }
    expect(pictureCost(t, "@cf/black-forest-labs/flux-2-dev").kind).toBe("unknown");
  });

  it.each([
    ["gemini-3.1-flash-lite-image", 0.034, 3],
    ["gemini-3.1-flash-image", 0.067, 7],
    ["gemini-3-pro-image", 0.134, 13],
    ["gemini-2.5-flash-image", 0.039, 4],
  ])("prices %s", (model, usd, cents) => {
    for (const t of ["gemini-image", "gemini"]) {
      expect(pictureCost(t, model)).toEqual({
        kind: "paid",
        usd,
        label: `Paid, about ${cents} cents each`,
      });
    }
  });

  it("marks other Gemini models paid without a price", () => {
    for (const model of ["gemini-9-image", "", "constructor"]) {
      expect(pictureCost("gemini", model)).toEqual({
        kind: "paid",
        label: "Paid, price not known",
      });
    }
  });

  it.each([null, undefined, "", "openrouter"])("is unsure about template %s", (t) => {
    expect(pictureCost(t, "gemini-3-pro-image")).toEqual({
      kind: "unknown",
      label: "Not sure if this is free",
    });
  });
});

describe("needsPictureConsent", () => {
  it("asks for paid and unknown only", () => {
    const asks = (["free", "daily", "paid", "unknown"] as const).map((kind) =>
      needsPictureConsent({ kind, label: "" }),
    );
    expect(asks).toEqual([false, false, true, true]);
  });
});

describe("picture consent", () => {
  it("keeps one model per connection", () => {
    const s = memory();
    expect(hasPictureConsent("a", "m1", s)).toBe(false);
    savePictureConsent("a", "m1", s);
    expect(hasPictureConsent("a", "m1", s)).toBe(true);
    expect(hasPictureConsent("b", "m1", s)).toBe(false);
    savePictureConsent("a", "m2", s);
    expect(hasPictureConsent("a", "m2", s)).toBe(true);
    expect(hasPictureConsent("a", "m1", s)).toBe(false);
  });

  it("clears one connection only", () => {
    const s = memory();
    savePictureConsent("a", "m", s);
    savePictureConsent("b", "m", s);
    clearPictureConsent("a", s);
    expect(hasPictureConsent("a", "m", s)).toBe(false);
    expect(hasPictureConsent("b", "m", s)).toBe(true);
  });

  it("ignores empty ids and models", () => {
    const s = memory();
    savePictureConsent("", "m", s);
    savePictureConsent("a", "  ", s);
    expect(s.data.size).toBe(0);
    expect(hasPictureConsent("a", "", s)).toBe(false);
  });

  it.each(["{", "null", "5", '{"a":"m"}', '[["a"]]', '[["a",5]]', "[null]"])(
    "treats damaged data %s as no consent",
    (raw) => {
      const s = memory(raw);
      expect(hasPictureConsent("a", "m", s)).toBe(false);
      savePictureConsent("a", "m", s);
      expect(hasPictureConsent("a", "m", s)).toBe(true);
    },
  );

  it("drops the oldest beyond 100 connections", () => {
    const s = memory();
    for (let i = 0; i <= 100; i++) savePictureConsent(`c${i}`, "m", s);
    expect(JSON.parse(s.data.get(KEY) ?? "[]")).toHaveLength(100);
    expect(hasPictureConsent("c0", "m", s)).toBe(false);
    expect(hasPictureConsent("c100", "m", s)).toBe(true);
  });

  it("survives broken or missing storage", () => {
    for (const s of [broken, null]) {
      expect(() => savePictureConsent("a", "m", s)).not.toThrow();
      expect(() => clearPictureConsent("a", s)).not.toThrow();
      expect(hasPictureConsent("a", "m", s)).toBe(false);
    }
    expect(hasPictureConsent("a", "m")).toBe(false);
  });
});
