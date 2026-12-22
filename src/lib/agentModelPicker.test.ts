import { describe, expect, it } from "vitest";
import {
  buildFullModelList,
  describeModelPurpose,
  formatModelListPrompt,
  formatModelPickerPrompt,
  parseModelPickerReply,
  pickRelevantModels,
  type PickerModelInfo,
} from "./agentModelPicker";

const models: PickerModelInfo[] = [
  { id: "bge-large:latest", capabilities: ["embedding"] },
  { id: "qwen3.5:9b", capabilities: ["completion", "tools", "thinking", "vision"] },
  { id: "qwen3.5:9b-64k", capabilities: ["completion", "vision"] },
  { id: "qwen3:5gb-32k", capabilities: ["completion", "tools", "thinking"] },
  { id: "llama3.1:latest", capabilities: ["completion", "tools"] },
  { id: "llava:latest", capabilities: ["completion", "vision"] },
  { id: "story-writer:latest", capabilities: ["completion"] },
];

describe("describeModelPurpose", () => {
  it("explains what models are for (text, image, code, embeddings, …)", () => {
    expect(describeModelPurpose("llava:latest", ["completion", "vision"])).toBe(
      "image understanding (vision; not image generation)",
    );
    expect(describeModelPurpose("qwen3.5:9b", ["completion", "tools", "thinking", "vision"])).toBe(
      "text chat + image understanding, tools, reasoning",
    );
    expect(describeModelPurpose("qwen3.5:9b-64k", ["completion", "vision"])).toBe(
      "text chat + image understanding, long context",
    );
    expect(describeModelPurpose("qwen2.5-coder:7b", ["completion", "tools"])).toBe(
      "code / programming, tools",
    );
    expect(describeModelPurpose("story-writer:latest", ["completion"])).toBe(
      "creative writing / roleplay",
    );
    expect(describeModelPurpose("bge-large:latest", ["embedding"])).toBe(
      "embeddings / search (not chat)",
    );
    expect(describeModelPurpose("llama3.1:latest", ["completion", "tools"])).toBe(
      "text chat, tools",
    );
  });
});

describe("pickRelevantModels", () => {
  it("puts favorites and current first, includes text + image, max 4, skips embeddings", () => {
    const picked = pickRelevantModels(models, ["qwen3.5:9b"], "qwen3.5:9b");
    expect(picked).toHaveLength(4);
    expect(picked[0]).toMatchObject({
      model: "qwen3.5:9b",
      tags: ["fav", "txt", "img", "current"],
    });
    expect(picked[0]?.description).toContain("image understanding");
    expect(picked.some((o) => o.tags.includes("txt") && !o.tags.includes("img"))).toBe(true);
    expect(picked.some((o) => o.tags.includes("img"))).toBe(true);
    expect(picked.some((o) => /bge-large/.test(o.model))).toBe(false);
  });

  it("includes the current model even when favorites fill the slots", () => {
    const picked = pickRelevantModels(
      models,
      ["qwen3:5gb-32k", "llama3.1:latest", "story-writer:latest", "llava:latest"],
      "qwen3.5:9b-64k",
    );
    expect(picked.some((o) => o.model === "qwen3.5:9b-64k")).toBe(true);
    expect(picked.some((o) => o.tags.includes("current"))).toBe(true);
  });

  it("prefers short official names over long hf.co paths and includes an img pick", () => {
    const picked = pickRelevantModels(
      [
        {
          id: "hf.co/someone/very-long-custom-model-name-GGUF:Q4_K_M",
          capabilities: ["completion"],
        },
        { id: "qwen3.5:9b", capabilities: ["completion", "vision"] },
        { id: "llama3.1:latest", capabilities: ["completion", "tools"] },
        { id: "llava:latest", capabilities: ["completion", "vision"] },
        { id: "story-writer:latest", capabilities: ["completion"] },
      ],
      ["qwen3.5:9b"],
      "qwen3.5:9b",
    );
    expect(picked.map((o) => o.model)).toContain("llava:latest");
    expect(picked.map((o) => o.model)).toContain("llama3.1:latest");
    expect(picked.map((o) => o.model)).not.toContain(
      "hf.co/someone/very-long-custom-model-name-GGUF:Q4_K_M",
    );
  });

  it("tags plain text and vision models and handles empty input", () => {
    const picked = pickRelevantModels(
      [
        { id: "llama3.1:latest", capabilities: ["completion"] },
        { id: "llava:latest", capabilities: ["completion", "vision"] },
      ],
      [],
      "llama3.1:latest",
    );
    expect(picked.map((o) => ({ model: o.model, tags: o.tags }))).toEqual([
      { model: "llama3.1:latest", tags: ["txt", "current"] },
      { model: "llava:latest", tags: ["txt", "img"] },
    ]);
    expect(pickRelevantModels([], ["x"], "y")).toEqual([]);
  });
});

describe("full model list", () => {
  it("orders favorites/current first, numbers entries with short descriptions, caps at 30", () => {
    const many: PickerModelInfo[] = Array.from({ length: 35 }, (_, i) => ({
      id: `model-${String(i + 1).padStart(2, "0")}:latest`,
      capabilities: ["completion"],
    }));
    const all = buildFullModelList(
      [...models, ...many],
      ["story-writer:latest"],
      "qwen3.5:9b",
      30,
    );
    expect(all).toHaveLength(30);
    expect(all[0]?.model).toBe("story-writer:latest");
    expect(all[1]?.model).toBe("qwen3.5:9b");
    const text = formatModelListPrompt("Ollama12gb", all, 42, "ollama");
    expect(text).toContain("Models for Ollama12gb (30 of 42)");
    expect(text).toContain("1. story-writer:latest — creative writing / roleplay · ★ fav");
    expect(text).toContain("2. qwen3.5:9b — ");
    expect(text).toContain("current");
    expect(text).toContain("12 more — use @ollama use <model>");
  });
});

describe("model picker formatting and replies", () => {
  it("renders numbered options with descriptions and x cancel hint", () => {
    const picked = pickRelevantModels(models, ["qwen3.5:9b"], "qwen3.5:9b");
    const text = formatModelPickerPrompt("Ollama12gb", picked);
    expect(text).toContain("reply 1-4 or x to cancel");
    expect(text).toContain("1. qwen3.5:9b — ");
    expect(text).toContain("★ fav · current");
  });

  it("parses numeric picks (up to 30) and x/cancel", () => {
    expect(parseModelPickerReply("1")).toEqual({ kind: "pick", index: 1 });
    expect(parseModelPickerReply(" 4. ")).toEqual({ kind: "pick", index: 4 });
    expect(parseModelPickerReply("30")).toEqual({ kind: "pick", index: 30 });
    expect(parseModelPickerReply("x")).toEqual({ kind: "cancel" });
    expect(parseModelPickerReply("X")).toEqual({ kind: "cancel" });
    expect(parseModelPickerReply("cancel")).toEqual({ kind: "cancel" });
    expect(parseModelPickerReply("0")).toBeNull();
    expect(parseModelPickerReply("hello")).toBeNull();
  });
});
