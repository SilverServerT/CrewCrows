import { describe, expect, it } from "vitest";
import {
  AGENT_IDENTITY_CREW_MAX_LENGTH,
  AGENT_IDENTITY_NAME_MAX_LENGTH,
  buildAgentIdentityPrompt,
  composeAgentSystemPrompt,
  CHAT_AGENT_RULES,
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
  const identity =
    'You are a Crow named Crowly and are part of the Crow Crew "Night Watch".';

  it("tells every chat agent it cannot make pictures, in few words", () => {
    expect(CHAT_AGENT_RULES).toContain("cannot make or post pictures");
    expect(CHAT_AGENT_RULES).toContain("never claim you did");
    expect(CHAT_AGENT_RULES).toContain("never write picture links");
    expect(CHAT_AGENT_RULES).toContain("one sentence");
    expect(CHAT_AGENT_RULES).toContain('"Generate an AI image"');
    expect(CHAT_AGENT_RULES).toContain("@img");
    expect(CHAT_AGENT_RULES).toContain("only in your answer");
    expect(CHAT_AGENT_RULES.length).toBeLessThan(420);
    expect(composeAgentSystemPrompt({})).toBe(CHAT_AGENT_RULES);
    expect(
      composeAgentSystemPrompt({ agentName: "  ", crewName: "  ", extra: "  " }),
    ).toBe(CHAT_AGENT_RULES);
  });

  it("joins identity, rules and extra with a blank line", () => {
    expect(
      composeAgentSystemPrompt({
        agentName: "Crowly",
        crewName: "Night Watch",
        extra: "  Use tools when helpful.  ",
      }),
    ).toBe(`${identity}\n\n${CHAT_AGENT_RULES}\n\nUse tools when helpful.`);
  });

  it("leaves the rules out for a program that carries its own", () => {
    expect(
      composeAgentSystemPrompt({
        agentName: "Crowly",
        crewName: "Night Watch",
        chatRules: false,
      }),
    ).toBe(identity);
    expect(composeAgentSystemPrompt({ chatRules: false })).toBeUndefined();
  });
});
