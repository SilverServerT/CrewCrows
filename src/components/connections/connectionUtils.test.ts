import { describe, expect, it } from "vitest";
import { isSameServer } from "./connectionUtils";

describe("isSameServer", () => {
  it("goes by scheme, host and port, not by the path", () => {
    expect(isSameServer("https://api.openai.com/v1", "https://API.openai.com/v2")).toBe(true);
    for (const other of [
      "https://api.groq.com/openai/v1",
      "http://api.openai.com/v1",
      "https://api.openai.com:8443/v1",
      "https://api.openai.com.example.net/v1",
      "https://api.openai.com@example.net/v1",
      "not an address",
      "",
    ]) {
      expect(isSameServer("https://api.openai.com/v1", other), other).toBe(false);
    }
  });

  it("wants the same command for a program on this device", () => {
    expect(isSameServer("stdio://npx tool", "stdio://npx tool")).toBe(true);
    expect(isSameServer("stdio://npx tool", "stdio://npx other")).toBe(false);
    expect(isSameServer("stdio://npx/a", "stdio://npx/b")).toBe(false);
  });
});
