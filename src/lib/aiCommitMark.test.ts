import { describe, expect, it } from "vitest";
import { markAiCommit, MAX_AGENT_COMMIT_CHARS } from "./aiCommitMark";

describe("markAiCommit", () => {
  it("ends the message with the agent and its model", () => {
    expect(markAiCommit("fix: door\n", { name: "Open", model: "gpt-x" })).toBe(
      "fix: door\n\nMade-by-AI: Open (gpt-x)",
    );
    expect(markAiCommit("fix: door", { name: "Open" })).toBe(
      "fix: door\n\nMade-by-AI: Open",
    );
  });

  it("keeps the mark on one line", () => {
    const text = markAiCommit("m", { name: "A\nSigned-off-by: B", model: "x\u2028y" });
    expect(text.split("\n")).toHaveLength(3);
  });

  it("always fits what the app accepts", () => {
    const longest = markAiCommit("m".repeat(MAX_AGENT_COMMIT_CHARS), {
      name: "n".repeat(500),
      model: "o".repeat(500),
    });
    expect(longest.length).toBeLessThanOrEqual(2000);
  });
});
