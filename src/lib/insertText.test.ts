import { describe, expect, it } from "vitest";
import { insertAtCursor } from "./insertText";

describe("insertAtCursor", () => {
  it("inserts in the middle", () => {
    expect(insertAtCursor("helloworld", 5, 5, " ")).toBe("hello world");
  });

  it("replaces a selection range", () => {
    expect(insertAtCursor("hello world", 6, 11, "crew")).toBe("hello crew");
  });

  it("appends at the end, including surrogate-pair emoji", () => {
    expect(insertAtCursor("hi ", 3, 3, "😀")).toBe("hi 😀");
    expect(insertAtCursor("", 0, 0, "🎉")).toBe("🎉");
  });
});
