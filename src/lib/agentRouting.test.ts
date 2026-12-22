import { describe, expect, it } from "vitest";
import {
  AGENT_INTRO_PROMPT,
  routeChatMessage,
  type RoutableAgent,
} from "./agentRouting";

const agents: RoutableAgent[] = [
  { agent: "Gemini Free (text)", handle: "gemini-free", online: true },
  { agent: "OpenRouter", handle: "openrouter", online: true },
  { agent: "Ollama", handle: "ollama", online: true },
  { agent: "OpenAI", handle: "openai", online: false },
];

describe("routeChatMessage", () => {
  it("routes explicit @handle / @name mentions exclusively and strips them", () => {
    expect(
      routeChatMessage({ text: "@openrouter explain quicksort", agents }),
    ).toEqual({
      targets: ["OpenRouter"],
      prompt: "explain quicksort",
      reason: "explicit",
      offline: [],
    });
    expect(
      routeChatMessage({
        text: "hey @Gemini Free (text)! summarize this",
        agents,
      }),
    ).toEqual({
      targets: ["Gemini Free (text)"],
      prompt: "hey ! summarize this",
      reason: "explicit",
      offline: [],
    });
  });

  it("uses the intro prompt when only a mention is sent", () => {
    const res = routeChatMessage({ text: "@ollama", agents });
    expect(res.targets).toEqual(["Ollama"]);
    expect(res.prompt).toBe(AGENT_INTRO_PROMPT);
  });

  it("dispatches multiple mentioned agents in mention order", () => {
    const res = routeChatMessage({
      text: "@openrouter compare with @ollama please",
      agents,
    });
    expect(res.targets).toEqual(["OpenRouter", "Ollama"]);
    expect(res.prompt).toBe("compare with please");
    expect(res.reason).toBe("explicit");
  });

  it("never falls back for an unknown @mention", () => {
    expect(
      routeChatMessage({
        text: "@nobody hello",
        agents,
        defaultAgent: "Ollama",
        followUpAgent: "OpenRouter",
      }),
    ).toEqual({
      targets: [],
      prompt: "@nobody hello",
      reason: "unknown-mention",
      offline: [],
    });
  });

  it("does not dispatch offline mentioned agents and reports them", () => {
    const res = routeChatMessage({ text: "@openai hi", agents });
    expect(res.targets).toEqual([]);
    expect(res.offline).toEqual(["OpenAI"]);
    expect(res.reason).toBe("offline");
    const mixed = routeChatMessage({ text: "@openai and @ollama hi", agents });
    expect(mixed.targets).toEqual(["Ollama"]);
    expect(mixed.offline).toEqual(["OpenAI"]);
    expect(mixed.reason).toBe("explicit");
  });

  it("is quiet on plain messages unless follow-up/default agent applies", () => {
    expect(routeChatMessage({ text: "just chatting", agents })).toEqual({
      targets: [],
      prompt: "just chatting",
      reason: "quiet",
      offline: [],
    });
    // A plain statement is NOT a follow-up even inside the window.
    expect(
      routeChatMessage({
        text: "plain status message with no mention",
        agents,
        followUpAgent: "OpenRouter",
      }),
    ).toEqual({
      targets: [],
      prompt: "plain status message with no mention",
      reason: "quiet",
      offline: [],
    });
    expect(
      routeChatMessage({
        text: "what about tomorrow?",
        agents,
        followUpAgent: "OpenRouter",
      }).targets,
    ).toEqual(["OpenRouter"]);
    expect(
      routeChatMessage({
        text: "hello",
        agents,
        followUpAgent: "OpenAI",
        defaultAgent: "Ollama",
      }),
    ).toMatchObject({ targets: ["Ollama"], reason: "default-agent" });
  });

  it("ignores agent-authored messages and empty text", () => {
    expect(
      routeChatMessage({
        text: "@ollama hi",
        agents,
        fromAgent: true,
      }).reason,
    ).toBe("agent-message");
    expect(routeChatMessage({ text: "   ", agents }).reason).toBe("empty");
  });

  it("does not treat email addresses as mentions", () => {
    const res = routeChatMessage({
      text: "mail me at user@ollama.dev",
      agents,
    });
    expect(res.targets).toEqual([]);
    expect(res.reason).toBe("quiet");
  });
});
