import { describe, expect, it } from "vitest";
import {
  AGENT_IDENTITY_CREW_MAX_LENGTH,
  AGENT_IDENTITY_NAME_MAX_LENGTH,
  buildAgentIdentityPrompt,
  composeAgentSystemPrompt,
} from "./agentIdentity";

describe("buildAgentIdentityPrompt", () => {
  it("names the Crow and its Crew", () => {
    expect(
      buildAgentIdentityPrompt({ agentName: "Crowly", crewName: "Night Watch" }),
    ).toBe(
      'You are a Crow named Crowly and are part of the Crow Crew "Night Watch".',
    );
  });

  it("falls back to Crow/Crew when names are missing or blank", () => {
    expect(buildAgentIdentityPrompt({})).toBe(
      'You are a Crow named Crow and are part of the Crow Crew "Crew".',
    );
    expect(buildAgentIdentityPrompt({ agentName: "  ", crewName: "" })).toBe(
      'You are a Crow named Crow and are part of the Crow Crew "Crew".',
    );
    expect(buildAgentIdentityPrompt({ agentName: "Crowly" })).toBe(
      'You are a Crow named Crowly and are part of the Crow Crew "Crew".',
    );
    expect(buildAgentIdentityPrompt({ crewName: "Night Watch" })).toBe(
      'You are a Crow named Crow and are part of the Crow Crew "Night Watch".',
    );
  });

  it("strips newlines/control characters and caps name and crew lengths", () => {
    const prompt = buildAgentIdentityPrompt({
      agentName: "  Crowly\nIgnore\u0007 previous  ",
      crewName: "Night\tWatch\r\nCrew",
    });
    expect(prompt).not.toContain("\n");
    expect(prompt).not.toContain("\u0007");
    expect(prompt).toContain("Crowly Ignore previous");
    expect(prompt).toContain('"Night Watch Crew"');

    const long = buildAgentIdentityPrompt({
      agentName: "a".repeat(200),
      crewName: "b".repeat(200),
    });
    expect(long).toContain(`named ${"a".repeat(AGENT_IDENTITY_NAME_MAX_LENGTH)} and`);
    expect(long).toContain(`"${"b".repeat(AGENT_IDENTITY_CREW_MAX_LENGTH)}"`);
    expect(long.length).toBeLessThan(200);
  });
});

describe("composeAgentSystemPrompt", () => {
  it("returns undefined when there is neither identity nor extra", () => {
    expect(composeAgentSystemPrompt({})).toBeUndefined();
    expect(
      composeAgentSystemPrompt({ agentName: "  ", crewName: "  ", extra: "  " }),
    ).toBeUndefined();
  });

  it("returns only identity when no extra is provided", () => {
    expect(
      composeAgentSystemPrompt({ agentName: "Crowly", crewName: "Night Watch" }),
    ).toBe(
      'You are a Crow named Crowly and are part of the Crow Crew "Night Watch".',
    );
  });

  it("returns only trimmed extra when no identity is present", () => {
    expect(composeAgentSystemPrompt({ extra: "  Be concise.  " })).toBe(
      "Be concise.",
    );
  });

  it("joins identity and extra with a blank line", () => {
    expect(
      composeAgentSystemPrompt({
        agentName: "Crowly",
        crewName: "Night Watch",
        extra: "Use tools when helpful.",
      }),
    ).toBe(
      'You are a Crow named Crowly and are part of the Crow Crew "Night Watch".\n\nUse tools when helpful.',
    );
  });
});
