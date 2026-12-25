import { describe, expect, it } from "vitest";
import { aiImageLabel } from "./aiImageLabel";

describe("aiImageLabel", () => {
  it("names the AI, its owner and the model", () => {
    expect(
      aiImageLabel({ handle: "art", connection: "Gemini", model: "flash" }, "Bob"),
    ).toBe("@art · Gemini · Bob's AI · flash");
  });
  it("leaves out what is not known", () => {
    expect(aiImageLabel({}, "")).toBe("AI image");
    expect(aiImageLabel({ connection: "Claude Crow" }, "Bob")).toBe(
      "Claude Crow · Bob's AI",
    );
  });
});
