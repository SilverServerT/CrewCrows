import { describe, expect, it } from "vitest";
import {
  AGENT_INTRO_PROMPT,
  buildCrowsBroadcastPrompt,
  parseCrowsBroadcast,
  routeChatMessage,
  type RoutableAgent,
} from "./agentRouting";

const agents: RoutableAgent[] = [
  { agent: "Gemini Free (text)", handle: "gemini-free", owner: "Me", online: true },
  { agent: "OpenRouter", handle: "openrouter", owner: "Me", online: true },
  { agent: "Ollama", handle: "ollama", owner: "Me", online: true },
  { agent: "OpenAI", handle: "openai", owner: "Me", online: false },
];

const t = (agent: string, owner = "Me") => ({ agent, owner });

describe("routeChatMessage", () => {
  it("routes explicit @handle / @name mentions exclusively and strips an opening one", () => {
    expect(
      routeChatMessage({
        text: "@openrouter explain quicksort",
        agents,
        senderName: "Me",
      }),
    ).toEqual({
      targets: [t("OpenRouter")],
      prompt: "explain quicksort",
      reason: "explicit",
      offline: [],
    });
    expect(
      routeChatMessage({
        text: "hey @Gemini Free (text)! summarize this",
        agents,
        senderName: "Me",
      }),
    ).toEqual({
      targets: [t("Gemini Free (text)")],
      prompt: "hey @Gemini Free (text)! summarize this",
      reason: "explicit",
      offline: [],
    });
  });

  it("uses the intro prompt when only a mention is sent", () => {
    const res = routeChatMessage({ text: "@ollama", agents, senderName: "Me" });
    expect(res.targets).toEqual([t("Ollama")]);
    expect(res.prompt).toBe(AGENT_INTRO_PROMPT);
  });

  it("dispatches multiple mentioned agents in mention order", () => {
    const res = routeChatMessage({
      text: "@openrouter compare with @ollama please",
      agents,
      senderName: "Me",
    });
    expect(res.targets).toEqual([t("OpenRouter"), t("Ollama")]);
    expect(res.prompt).toBe("@openrouter compare with @ollama please");
    expect(res.reason).toBe("explicit");
  });

  it("keeps the names inside the text, so the agent knows whom to tell", () => {
    const prompt = (text: string) =>
      routeChatMessage({ text, agents, senderName: "Me" }).prompt;
    const handOver = "@ollama write it, then say: @openrouter tell @ollama.\nDone";
    expect(prompt(handOver)).toBe(handOver);
    expect(prompt("ask @ollama@Me about it")).toBe("ask @ollama@Me about it");
    // Names that only open the message are the address, not the text.
    expect(prompt("@openrouter @ollama compare notes")).toBe("compare notes");
  });

  it("never falls back for an unknown @mention", () => {
    expect(
      routeChatMessage({
        text: "@nobody hello",
        agents,
        senderName: "Me",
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
    const res = routeChatMessage({ text: "@openai hi", agents, senderName: "Me" });
    expect(res.targets).toEqual([]);
    expect(res.offline).toEqual(["OpenAI"]);
    expect(res.reason).toBe("offline");
    const mixed = routeChatMessage({
      text: "@openai and @ollama hi",
      agents,
      senderName: "Me",
    });
    expect(mixed.targets).toEqual([t("Ollama")]);
    expect(mixed.offline).toEqual(["OpenAI"]);
    expect(mixed.reason).toBe("explicit");
  });

  it("is quiet on plain messages unless follow-up/default agent applies", () => {
    expect(
      routeChatMessage({ text: "just chatting", agents, senderName: "Me" }),
    ).toEqual({
      targets: [],
      prompt: "just chatting",
      reason: "quiet",
      offline: [],
    });
    expect(
      routeChatMessage({
        text: "plain status message with no mention",
        agents,
        senderName: "Me",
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
        senderName: "Me",
        followUpAgent: "OpenRouter",
      }).targets,
    ).toEqual([t("OpenRouter")]);
    expect(
      routeChatMessage({
        text: "hello",
        agents,
        senderName: "Me",
        followUpAgent: "OpenAI",
        defaultAgent: "Ollama",
      }),
    ).toMatchObject({ targets: [t("Ollama")], reason: "default-agent" });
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
      senderName: "Me",
    });
    expect(res.targets).toEqual([]);
    expect(res.reason).toBe("quiet");
  });

  it("follow-up/default identity keeps the answering owner", () => {
    const same: RoutableAgent[] = [
      { agent: "Cloudflare Workers AI", handle: "cloudflare-workers-ai", owner: "Alice", online: true },
      { agent: "Cloudflare Workers AI", handle: "cloudflare-workers-ai", owner: "Bob", online: true },
    ];
    // Explicit owner wins even when the sender owns a same-named agent.
    expect(
      routeChatMessage({
        text: "what about that?",
        agents: same,
        senderName: "Alice",
        followUpAgent: { agent: "Cloudflare Workers AI", owner: "Bob" },
      }),
    ).toMatchObject({
      targets: [t("Cloudflare Workers AI", "Bob")],
      reason: "follow-up",
    });
    // Owner-qualified default agent works the same way.
    expect(
      routeChatMessage({
        text: "hello",
        agents: same,
        senderName: "Alice",
        defaultAgent: { agent: "cloudflare workers ai", owner: "Bob" },
      }),
    ).toMatchObject({
      targets: [t("Cloudflare Workers AI", "Bob")],
      reason: "default-agent",
    });
    // Unknown owner never falls back to a different owner's agent.
    expect(
      routeChatMessage({
        text: "why?",
        agents: same,
        senderName: "Alice",
        followUpAgent: { agent: "Cloudflare Workers AI", owner: "Carol" },
      }).reason,
    ).toBe("quiet");
    // Without an owner, a unique online match disambiguates.
    expect(
      routeChatMessage({
        text: "why?",
        agents: [
          { agent: "Ollama", handle: "ollama", owner: "Alice", online: true },
          { agent: "Ollama", handle: "ollama", owner: "Bob", online: false },
        ],
        senderName: "Charlie",
        followUpAgent: "Ollama",
      }),
    ).toMatchObject({
      targets: [t("Ollama", "Alice")],
      reason: "follow-up",
    });
  });

  it("owner-aware: prefers sender's own agent when two members share a handle", () => {
    const cf: RoutableAgent[] = [
      { agent: "Cloudflare Workers AI", handle: "cloudflare-workers-ai", owner: "Me", online: true, local: true },
      { agent: "Cloudflare Workers AI", handle: "cloudflare-workers-ai", owner: "Alice", online: true },
    ];
    expect(
      routeChatMessage({ text: "@cloudflare-workers-ai hi", agents: cf, senderName: "Me" }),
    ).toMatchObject({ targets: [t("Cloudflare Workers AI", "Me")], reason: "explicit" });
    // Bob owns neither -> ambiguous unless qualified by owner.
    expect(
      routeChatMessage({ text: "@cloudflare-workers-ai hi", agents: cf, senderName: "Bob" }),
    ).toMatchObject({ targets: [], reason: "ambiguous-mention" });
    expect(
      routeChatMessage({
        text: "@cloudflare-workers-ai@Alice hi",
        agents: cf,
        senderName: "Bob",
      }),
    ).toMatchObject({ targets: [t("Cloudflare Workers AI", "Alice")], reason: "explicit" });
    // If Bob has his own disconnected one and Alice's is online -> Alice's.
    const cf2: RoutableAgent[] = [
      { agent: "Cloudflare Workers AI", handle: "cloudflare-workers-ai", owner: "Alice", online: true },
      { agent: "Cloudflare Workers AI", handle: "cloudflare-workers-ai", owner: "Bob", online: false },
    ];
    expect(
      routeChatMessage({ text: "@cloudflare-workers-ai hi", agents: cf2, senderName: "Bob" }),
    ).toMatchObject({ targets: [], reason: "offline", offline: ["Cloudflare Workers AI"] });
    // With Bob's online too, Bob's own wins.
    cf2[1] = { ...cf2[1], online: true };
    expect(
      routeChatMessage({ text: "@cloudflare-workers-ai hi", agents: cf2, senderName: "Bob" }),
    ).toMatchObject({ targets: [t("Cloudflare Workers AI", "Bob")] });
  });
});

describe("offline follow-up/default targets", () => {
  const offlineAgents: RoutableAgent[] = [
    { agent: "Ollama", handle: "ollama", owner: "Me", online: false },
  ];
  it("never dispatches an offline follow-up target", () => {
    const res = routeChatMessage({
      text: "continue?",
      agents: offlineAgents,
      senderName: "Me",
      followUpAgent: "Ollama",
    });
    expect(res).toMatchObject({
      targets: [],
      reason: "offline",
      offline: ["Ollama"],
    });
  });

  it("never dispatches an offline default agent", () => {
    const res = routeChatMessage({
      text: "hello there",
      agents: offlineAgents,
      senderName: "Me",
      defaultAgent: "Ollama",
    });
    expect(res).toMatchObject({
      targets: [],
      reason: "offline",
      offline: ["Ollama"],
    });
  });
});

describe("parseCrowsBroadcast / buildCrowsBroadcastPrompt", () => {
  it("detects @crows case-insensitively and strips the token", () => {
    expect(parseCrowsBroadcast("@crows")).toEqual({
      broadcast: true,
      rest: "",
    });
    expect(parseCrowsBroadcast("@CROWS  what is the plan?")).toEqual({
      broadcast: true,
      rest: "what is the plan?",
    });
    expect(parseCrowsBroadcast("hey @crows, status please!")).toEqual({
      broadcast: true,
      rest: "hey status please!",
    });
    expect(parseCrowsBroadcast("email foo@crows.example")).toEqual({
      broadcast: false,
      rest: "email foo@crows.example",
    });
    expect(parseCrowsBroadcast("ping @crowsy")).toEqual({
      broadcast: false,
      rest: "ping @crowsy",
    });
  });

  it("builds short prompts for bare and text-followed broadcasts", () => {
    const bare = buildCrowsBroadcastPrompt("");
    expect(bare).toContain("@crows");
    expect(bare).toContain("Crow name");
    expect(bare).toContain("short");
    const withText = buildCrowsBroadcastPrompt("summarize the release");
    expect(withText).toContain("summarize the release");
    expect(withText).toContain("Crow name");
    expect(withText).toContain("briefly");
  });
});
