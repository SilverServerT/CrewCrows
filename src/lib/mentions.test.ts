import { describe, expect, it } from "vitest";
import {
  findMentionToken,
  matchAgentAliases,
  matchAgentMentions,
  rankMentionCandidates,
  replaceMention,
} from "./mentions";

describe("findMentionToken", () => {
  it("finds a token at the start of the draft", () => {
    expect(findMentionToken("@Sil", 4)).toEqual({ start: 0, query: "Sil" });
  });

  it("finds a token after whitespace, ending at the cursor", () => {
    expect(findMentionToken("hey @Sil there", 8)).toEqual({
      start: 4,
      query: "Sil",
    });
  });

  it("returns null when the cursor is past the token", () => {
    expect(findMentionToken("hey @Silver ", 12)).toBeNull();
    expect(findMentionToken("hello", 5)).toBeNull();
  });

  it("does not trigger inside an email-like word", () => {
    expect(findMentionToken("user@host", 9)).toBeNull();
  });

  it("matches an empty query right after @", () => {
    expect(findMentionToken("hi @", 4)).toEqual({ start: 3, query: "" });
  });
});

describe("rankMentionCandidates", () => {
  it("prefix matches come before substring matches", () => {
    expect(
      rankMentionCandidates(["xSilver", "SilverServerT", "silverfrost"], "silv"),
    ).toEqual(["silverfrost", "SilverServerT", "xSilver"]);
  });

  it("empty query returns alphabetical candidates up to the limit", () => {
    expect(rankMentionCandidates(["Rens", "Anna", "Mike"], "")).toEqual([
      "Anna",
      "Mike",
      "Rens",
    ]);
    expect(rankMentionCandidates(["a", "b", "c"], "", 2)).toEqual(["a", "b"]);
  });

  it("no matches returns an empty list", () => {
    expect(rankMentionCandidates(["Anna"], "zzz")).toEqual([]);
  });
});

describe("replaceMention", () => {
  it("replaces the token with @Name plus a trailing space", () => {
    const text = "hey @Sil you";
    const token = findMentionToken(text, 8);
    expect(token).not.toBeNull();
    if (!token) return;
    expect(replaceMention(text, token, 8, "SilverServerT")).toBe(
      "hey @SilverServerT  you",
    );
  });
});

describe("matchAgentMentions", () => {
  it("matches multi-word agent names and strips the mention from the prompt", () => {
    expect(
      matchAgentMentions(
        "@Gemini Free (text) explain quicksort briefly",
        ["Gemini Free (text)", "Ollama"],
      ),
    ).toEqual({
      agents: ["Gemini Free (text)"],
      prompt: "explain quicksort briefly",
    });
  });

  it("prefers the longest overlapping name and keeps appearance order", () => {
    expect(
      matchAgentMentions("hey @Ollama and @Gemini Free (text): compare notes", [
        "Gemini",
        "Gemini Free (text)",
        "Ollama",
      ]),
    ).toEqual({
      agents: ["Ollama", "Gemini Free (text)"],
      prompt: "hey and : compare notes",
    });
  });

  it("requires a boundary and ignores email-like or substring names", () => {
    expect(matchAgentMentions("mail me at user@Ollama.dev", ["Ollama"])).toEqual({
      agents: [],
      prompt: "mail me at user@Ollama.dev",
    });
    expect(matchAgentMentions("@OllamaX hi", ["Ollama"])).toEqual({
      agents: [],
      prompt: "@OllamaX hi",
    });
  });

  it("is case-insensitive and handles regex characters in names", () => {
    expect(
      matchAgentMentions("@my.agent[1] hello", ["my.agent[1]"]),
    ).toEqual({ agents: ["my.agent[1]"], prompt: "hello" });
    expect(matchAgentMentions("@ollama hi", ["Ollama"])).toEqual({
      agents: ["Ollama"],
      prompt: "hi",
    });
  });
});

describe("matchAgentAliases", () => {
  it("maps short handles and full names to canonical agent ids", () => {
    const agents = [
      { id: "Gemini Free (text)", aliases: ["Gemini Free (text)", "gemini-free"] },
      { id: "OpenRouter", aliases: ["OpenRouter", "openrouter"] },
    ];
    expect(matchAgentAliases("@openrouter compare these", agents)).toEqual({
      ids: ["OpenRouter"],
      prompt: "compare these",
    });
    expect(
      matchAgentAliases("hey @gemini-free and @OpenRouter: go", agents),
    ).toEqual({ ids: ["Gemini Free (text)", "OpenRouter"], prompt: "hey and : go" });
    expect(matchAgentAliases("no mentions here", agents)).toEqual({
      ids: [],
      prompt: "no mentions here",
    });
  });
});
