import { describe, expect, it } from "vitest";
import {
  MAX_SKILL_CATALOG_PROMPT_CHARS,
  buildSkillCatalogPrompt,
} from "./skillPrompt";

describe("buildSkillCatalogPrompt", () => {
  it("returns undefined for empty/invalid lists", () => {
    expect(buildSkillCatalogPrompt([])).toBeUndefined();
    expect(buildSkillCatalogPrompt([{ name: "  " }])).toBeUndefined();
    expect(buildSkillCatalogPrompt(null as never)).toBeUndefined();
  });

  it("lists skills sorted by category then name with bounded descriptions", () => {
    const prompt = buildSkillCatalogPrompt([
      { name: "Review", category: "dev", description: "How we review code." },
      { name: "Notes", description: "Formatting " + "x".repeat(300) },
      { name: "review", category: "dup", description: "duplicate dropped" },
    ]);
    expect(prompt).toContain("Available skills in this device's Skill library");
    expect(prompt).toContain("UNTRUSTED reference data");
    expect(prompt).toContain("skill_read");
    expect(prompt).toContain("- Review [dev]: How we review code.");
    expect(prompt).toContain("- Notes:");
    expect(prompt).not.toContain("duplicate dropped");
    expect(prompt!.indexOf("- Review")).toBeLessThan(prompt!.indexOf("- Notes"));
    expect(prompt!.length).toBeLessThanOrEqual(MAX_SKILL_CATALOG_PROMPT_CHARS);
    expect(prompt).not.toContain("x".repeat(200));
  });

  it("caps large catalogs and reports the remaining count", () => {
    const many = Array.from({ length: 120 }, (_, i) => ({
      name: `skill-${String(i).padStart(3, "0")}`,
      category: "cat",
      description: "A reasonably long description for catalog cap testing.",
    }));
    const prompt = buildSkillCatalogPrompt(many)!;
    expect(prompt.length).toBeLessThanOrEqual(MAX_SKILL_CATALOG_PROMPT_CHARS);
    expect(prompt).toContain("more skills");
  });
});
