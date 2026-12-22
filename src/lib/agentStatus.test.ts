import { describe, expect, it } from "vitest";
import {
  agentStatusBadge,
  buildCrewAgentStatus,
  isAgentStatusFresh,
  parseCrewAgentStatus,
} from "./agentStatus";

describe("buildCrewAgentStatus", () => {
  it("builds a valid entry with defaults", () => {
    const built = buildCrewAgentStatus({
      from: "Maya",
      kind: "tool",
      detail: "editing src/lib/vdo.ts",
      ts: 1_700_000_000_000,
    });
    expect(built).toEqual({
      from: "Maya",
      kind: "tool",
      detail: "editing src/lib/vdo.ts",
      ts: 1_700_000_000_000,
    });
  });

  it("rejects missing sender, unknown kind, and over-long detail", () => {
    expect(buildCrewAgentStatus({ from: "", kind: "working" })).toBeNull();
    expect(
      buildCrewAgentStatus({ from: "x".repeat(65), kind: "working" }),
    ).toBeNull();
    expect(
      buildCrewAgentStatus({
        from: "Maya",
        kind: "bogus" as never,
      }),
    ).toBeNull();
    expect(
      buildCrewAgentStatus({
        from: "Maya",
        kind: "working",
        detail: "y".repeat(141),
      }),
    ).toBeNull();
  });

  it("defaults ts to now when missing or invalid", () => {
    const before = Date.now();
    const built = buildCrewAgentStatus({ from: "Maya", kind: "thinking" });
    expect(built?.ts).toBeGreaterThanOrEqual(before);
    expect(built?.detail).toBe("");
  });
});

describe("parseCrewAgentStatus", () => {
  it("parses inner entries and pipe wrappers", () => {
    const inner = { from: "Maya", kind: "done", detail: "", ts: 42 };
    expect(parseCrewAgentStatus(inner)).toEqual(inner);
    expect(
      parseCrewAgentStatus({ dataReceived: { crewAgentStatus: inner } }),
    ).toEqual(inner);
    expect(
      parseCrewAgentStatus({ sendData: { crewAgentStatus: inner } }),
    ).toEqual(inner);
    expect(parseCrewAgentStatus({ crewAgentStatus: inner })).toEqual(inner);
  });

  it("rejects garbage and unknown kinds", () => {
    expect(parseCrewAgentStatus(null)).toBeNull();
    expect(parseCrewAgentStatus("nope")).toBeNull();
    expect(parseCrewAgentStatus({ from: "Maya", kind: "evil" })).toBeNull();
    expect(parseCrewAgentStatus({ kind: "working" })).toBeNull();
    expect(
      parseCrewAgentStatus({
        from: "Maya",
        kind: "working",
        detail: "z".repeat(500),
      }),
    ).toBeNull();
  });
});

describe("badge + freshness", () => {
  it("renders kind label with detail", () => {
    expect(
      agentStatusBadge({
        from: "Maya",
        kind: "tool",
        detail: "running tests",
        ts: 1,
      }),
    ).toBe("agent using a tool · running tests");
    expect(
      agentStatusBadge({ from: "Maya", kind: "done", detail: "", ts: 1 }),
    ).toBe("agent done");
  });

  it("freshness window is five minutes", () => {
    const now = 1_700_000_000_000;
    expect(
      isAgentStatusFresh(
        { from: "M", kind: "working", detail: "", ts: now - 60_000 },
        now,
      ),
    ).toBe(true);
    expect(
      isAgentStatusFresh(
        { from: "M", kind: "working", detail: "", ts: now - 6 * 60_000 },
        now,
      ),
    ).toBe(false);
  });
});
