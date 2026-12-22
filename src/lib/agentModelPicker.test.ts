import { describe, expect, it } from "vitest";
import {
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

describe("pickRelevantModels", () => {
  it("puts favorites and current first, includes text + image, max 4, skips embeddings", () => {
    const picked = pickRelevantModels(
      models,
      ["qwen3.5:9b"],
      "qwen3.5:9b",
    );
    expect(picked).toHaveLength(4);
    expect(picked[0]).toEqual({
      model: "qwen3.5:9b",
      tags: ["fav", "txt", "img", "current"],
    });
    // Something plain-text and something image-capable are both present.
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
    expect(picked).toEqual([
      { model: "llama3.1:latest", tags: ["txt", "current"] },
      { model: "llava:latest", tags: ["txt", "img"] },
    ]);
    expect(pickRelevantModels([], ["x"], "y")).toEqual([]);
  });
});

describe("model picker formatting and replies", () => {
  it("renders numbered options with tags and x cancel hint", () => {
    const text = formatModelPickerPrompt("Ollama12gb", [
      { model: "qwen3.5:9b", tags: ["fav", "txt", "current"] },
      { model: "llava:latest", tags: ["txt", "img"] },
    ]);
    expect(text).toContain("reply 1-2 or x to cancel");
    expect(text).toContain("1. qwen3.5:9b [fav · txt · current]");
    expect(text).toContain("2. llava:latest [txt · img]");
  });

  it("parses numeric picks and x/cancel", () => {
    expect(parseModelPickerReply("1")).toEqual({ kind: "pick", index: 1 });
    expect(parseModelPickerReply(" 4. ")).toEqual({ kind: "pick", index: 4 });
    expect(parseModelPickerReply("x")).toEqual({ kind: "cancel" });
    expect(parseModelPickerReply("X")).toEqual({ kind: "cancel" });
    expect(parseModelPickerReply("cancel")).toEqual({ kind: "cancel" });
    expect(parseModelPickerReply("0")).toBeNull();
    expect(parseModelPickerReply("hello")).toBeNull();
  });
});
