import { describe, expect, it } from "vitest";
import {
  KNOWLEDGE_AGENTS_FILE,
  KNOWLEDGE_FILE,
  MAX_KNOWLEDGE_FILE_CHARS,
  MAX_KNOWLEDGE_PROMPT_CHARS,
  MAX_KNOWLEDGE_WRITE_CHARS,
  buildSharedKnowledgePrompt,
  cleanKnowledgeText,
  nextKnowledgeText,
} from "./sharedKnowledge";

describe("cleanKnowledgeText", () => {
  it("normalizes newlines, strips NUL/control chars, and trims", () => {
    expect(cleanKnowledgeText("  a\r\nb\u0000c\u0007  ")).toBe("a\nbc");
    expect(cleanKnowledgeText(42)).toBe("");
    expect(cleanKnowledgeText("   ")).toBe("");
  });

  it("caps oversized text with a truncation marker", () => {
    const out = cleanKnowledgeText("x".repeat(100), 40);
    expect(out.length).toBeLessThanOrEqual(40);
    expect(out.endsWith("…[truncated]")).toBe(true);
  });
});

describe("buildSharedKnowledgePrompt", () => {
  it("returns undefined when neither file has content", () => {
    expect(buildSharedKnowledgePrompt({})).toBeUndefined();
    expect(
      buildSharedKnowledgePrompt({ primary: "  ", agents: null }),
    ).toBeUndefined();
  });

  it("includes primary and AGENTS.md sections with paths", () => {
    const prompt = buildSharedKnowledgePrompt({
      primary: "Branch collab. Coder owns greeting.js.",
      agents: "Always run repo_build before pushing.",
    });
    expect(prompt).toContain("Shared workspace knowledge");
    expect(prompt).toContain(`### ${KNOWLEDGE_FILE}`);
    expect(prompt).toContain("Branch collab. Coder owns greeting.js.");
    expect(prompt).toContain(`### ${KNOWLEDGE_AGENTS_FILE}`);
    expect(prompt).toContain("Always run repo_build before pushing.");
    expect(prompt).toContain("knowledge_write");
    expect(prompt!.length).toBeLessThanOrEqual(MAX_KNOWLEDGE_PROMPT_CHARS);
  });

  it("works with only AGENTS.md and clamps total length", () => {
    const onlyAgents = buildSharedKnowledgePrompt({
      agents: "Conventions only",
    });
    expect(onlyAgents).toContain("Conventions only");
    expect(onlyAgents).not.toContain(KNOWLEDGE_FILE);

    const big = buildSharedKnowledgePrompt({
      primary: "P".repeat(MAX_KNOWLEDGE_PROMPT_CHARS),
      agents: "A".repeat(MAX_KNOWLEDGE_PROMPT_CHARS),
    });
    expect(big!.length).toBeLessThanOrEqual(MAX_KNOWLEDGE_PROMPT_CHARS);
    expect(big!.startsWith("Shared workspace knowledge")).toBe(true);
  });
});

describe("nextKnowledgeText", () => {
  it("appends with a blank line and creates from empty", () => {
    const first = nextKnowledgeText("", "First note");
    expect(first).toEqual({ ok: true, text: "First note\n", mode: "append" });
    const second = nextKnowledgeText("First note\n", "Second note");
    expect(second).toEqual({
      ok: true,
      text: "First note\n\nSecond note\n",
      mode: "append",
    });
  });

  it("replaces existing content in replace mode", () => {
    expect(nextKnowledgeText("old stuff", "new stuff", "replace")).toEqual({
      ok: true,
      text: "new stuff\n",
      mode: "replace",
    });
  });

  it("rejects empty, non-string, oversize, and invalid mode", () => {
    expect(nextKnowledgeText("", " ").ok).toBe(false);
    expect(nextKnowledgeText("", 123).ok).toBe(false);
    expect(nextKnowledgeText("", "note", "bad").ok).toBe(false);
    expect(
      nextKnowledgeText("", "x".repeat(MAX_KNOWLEDGE_WRITE_CHARS + 1)).ok,
    ).toBe(false);
    const full = "x".repeat(MAX_KNOWLEDGE_FILE_CHARS - 5);
    expect(nextKnowledgeText(full, "extra").ok).toBe(false);
    expect(nextKnowledgeText(full, "short", "replace").ok).toBe(true);
  });
});
