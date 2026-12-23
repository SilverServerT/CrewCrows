import { describe, expect, it } from "vitest";
import { parseModelChatCommand, parseModelPromptCommand } from "./agentModelCommand";
import type { ConnectionEntry } from "./connections";

const conns: ConnectionEntry[] = [
  {
    id: "c1",
    name: "Ollama12gb",
    kind: "llm",
    url: "http://localhost:11434/",
    model: "qwen3.5:9b",
    templateId: "ollama",
    agentHandle: "ollama",
  },
  {
    id: "c2",
    name: "Ollama6gb",
    kind: "llm",
    url: "http://localhost:11434/",
    model: "qwen3:8b",
    templateId: "ollama",
  },
  {
    id: "c3",
    name: "Gemini Free (text)",
    kind: "llm",
    url: "https://generativelanguage.googleapis.com/v1beta/openai",
    templateId: "gemini",
  },
];

describe("parseModelPromptCommand", () => {
  it("parses switch phrasings", () => {
    expect(parseModelPromptCommand("switch to qwen3.5:9b-64k")).toEqual({
      kind: "switch",
      model: "qwen3.5:9b-64k",
    });
    expect(parseModelPromptCommand("change model to llama3.1:latest")).toEqual({
      kind: "switch",
      model: "llama3.1:latest",
    });
    expect(parseModelPromptCommand("use model qwen3:8b")).toEqual({
      kind: "switch",
      model: "qwen3:8b",
    });
    expect(parseModelPromptCommand("model qwen3:8b")).toEqual({
      kind: "switch",
      model: "qwen3:8b",
    });
    expect(parseModelPromptCommand("switch to model llama3.1:latest?")).toEqual({
      kind: "switch",
      model: "llama3.1:latest",
    });
    expect(parseModelPromptCommand("use qwen3:8b")).toEqual({
      kind: "switch",
      model: "qwen3:8b",
    });
    expect(parseModelPromptCommand('model "qwen3:8b"')).toEqual({
      kind: "switch",
      model: "qwen3:8b",
    });
  });

  it("parses picker vs full-list phrasings", () => {
    expect(parseModelPromptCommand("models")).toEqual({ kind: "list" });
    expect(parseModelPromptCommand("what models do you have?")).toEqual({
      kind: "list",
    });
    expect(parseModelPromptCommand("list")).toEqual({ kind: "all" });
    expect(parseModelPromptCommand("ls")).toEqual({ kind: "all" });
    expect(parseModelPromptCommand("list models")).toEqual({ kind: "all" });
    expect(parseModelPromptCommand("list all models")).toEqual({ kind: "all" });
    expect(parseModelPromptCommand("all models")).toEqual({ kind: "all" });
    expect(parseModelPromptCommand("models all")).toEqual({ kind: "all" });
  });

  it("parses help / bare model phrasings", () => {
    expect(parseModelPromptCommand("model")).toEqual({ kind: "help" });
    expect(parseModelPromptCommand("model?")).toEqual({ kind: "help" });
    expect(parseModelPromptCommand("help")).toEqual({ kind: "help" });
    expect(parseModelPromptCommand("how do i change model?")).toEqual({
      kind: "help",
    });
    expect(parseModelPromptCommand("change model")).toEqual({ kind: "help" });
    // model followed by an id is still a switch.
    expect(parseModelPromptCommand("model qwen3:8b")).toEqual({
      kind: "switch",
      model: "qwen3:8b",
    });
  });

  it("leaves normal chat alone", () => {
    expect(parseModelPromptCommand("explain quicksort")).toBeNull();
    expect(parseModelPromptCommand("use JSON output")).toBeNull();
    expect(parseModelPromptCommand("use json")).toBeNull();
    expect(parseModelPromptCommand("")).toBeNull();
  });
});

describe("parseModelChatCommand", () => {
  it("resolves an explicit handle or connection name to a local connection", () => {
    expect(parseModelChatCommand("@ollama switch to qwen3:8b", conns)).toEqual({
      kind: "switch",
      model: "qwen3:8b",
      connectionId: "c1",
      connectionName: "Ollama12gb",
      handle: "ollama",
    });
    expect(parseModelChatCommand("@Ollama6gb model qwen3:8b", conns)).toEqual({
      kind: "switch",
      model: "qwen3:8b",
      connectionId: "c2",
      connectionName: "Ollama6gb",
      handle: "ollama6gb",
    });
    expect(parseModelChatCommand("@ollama models", conns)).toEqual({
      kind: "list",
      connectionId: "c1",
      connectionName: "Ollama12gb",
      handle: "ollama",
    });
    expect(parseModelChatCommand("@ollama model", conns)).toEqual({
      kind: "help",
      connectionId: "c1",
      connectionName: "Ollama12gb",
      handle: "ollama",
    });
    expect(parseModelChatCommand("@ollama list", conns)).toEqual({
      kind: "all",
      connectionId: "c1",
      connectionName: "Ollama12gb",
      handle: "ollama",
    });
  });

  it("requires exactly one known @mention", () => {
    expect(parseModelChatCommand("switch to qwen3:8b", conns)).toBeNull();
    expect(parseModelChatCommand("@nobody switch to qwen3:8b", conns)).toBeNull();
    expect(
      parseModelChatCommand("@ollama and @ollama6gb model qwen3:8b", conns),
    ).toBeNull();
  });

  it("does not treat normal agent prompts as commands", () => {
    expect(parseModelChatCommand("@ollama explain quicksort", conns)).toBeNull();
    expect(
      parseModelChatCommand("@gemini-free install a story about crows", conns),
    ).toBeNull();
  });
});

describe("parseModelChatCommand with custom agent names", () => {
  const named: ConnectionEntry[] = [
    {
      id: "named-1",
      name: "Ollama PC2",
      agentName: "Crowly",
      kind: "llm",
      url: "http://localhost:11434/",
      model: "qwen3.5:9b",
      templateId: "ollama",
    },
  ];

  it("accepts @AgentName and keeps the underlying connection name", () => {
    expect(
      parseModelChatCommand("@Crowly switch to qwen3:8b", named),
    ).toEqual({
      kind: "switch",
      model: "qwen3:8b",
      connectionId: "named-1",
      connectionName: "Ollama PC2",
      handle: "crowly",
    });
    expect(parseModelChatCommand("@crowly models", named)).toEqual({
      kind: "list",
      connectionId: "named-1",
      connectionName: "Ollama PC2",
      handle: "crowly",
    });
  });

  it("still accepts the legacy connection name and derived handle", () => {
    expect(
      parseModelChatCommand("@Ollama PC2 switch to qwen3:8b", named),
    ).toEqual({
      kind: "switch",
      model: "qwen3:8b",
      connectionId: "named-1",
      connectionName: "Ollama PC2",
      handle: "crowly",
    });
    expect(parseModelChatCommand("@Ollama PC2 help", named)).toEqual({
      kind: "help",
      connectionId: "named-1",
      connectionName: "Ollama PC2",
      handle: "crowly",
    });
  });
});
