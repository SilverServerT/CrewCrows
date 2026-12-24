import { agentHandleFor as handleAmong, type HandleSource } from "./agentHandles";
import { describe, expect, it } from "vitest";
import {
  agentDisplayName,
  agentMatchesLabel,
  buildCrewAgentJob,
  defaultAgentHandle,
  normalizeAgentHandle,
  buildCrewAgentResult,
  IdDedupe,
  loadAgentShareSettings,
  nextJobAfterResult,
  parseCrewAgentJob,
  parseCrewAgentResult,
  saveAgentShareSettings,
  shouldAppendAgentResult,
  validateAgentShareSettings,
  AGENT_JOB_MAX_HOPS,
  type CrewAgentJob,
} from "./agentJobs";
import type { CrewStorage } from "./crews";

function fakeStorage(initial: Record<string, string> = {}): CrewStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const agentHandleFor = (conn: Omit<HandleSource, "id">) =>
  handleAmong({ id: "a", ...conn }, [{ id: "a", ...conn }]);

describe("agent share settings", () => {
  it("defaults off and round-trips", () => {
    const storage = fakeStorage();
    expect(loadAgentShareSettings(storage)).toEqual({
      enabled: false,
      connectionId: "",
      crewId: "",
    });
    const saved = saveAgentShareSettings(
      { enabled: true, connectionId: "conn-1", crewId: "crew-9" },
      storage,
    );
    expect(saved.ok).toBe(true);
    expect(loadAgentShareSettings(storage)).toEqual({
      enabled: true,
      connectionId: "conn-1",
      crewId: "crew-9",
    });
  });

  it("enabled without a connection is rejected", () => {
    expect(
      validateAgentShareSettings({
        enabled: true,
        connectionId: "",
        crewId: "",
      }),
    ).toEqual({
      ok: false,
      error: "Pick a connection to share before enabling group share.",
    });
  });

  it("tampered storage falls back to off", () => {
    const storage = fakeStorage({
      "crew.agentshare.v1": JSON.stringify({
        enabled: true,
        connectionId: "",
        crewId: "",
      }),
    });
    expect(loadAgentShareSettings(storage).enabled).toBe(false);
  });
});

describe("job/result envelopes", () => {
  const jobInput = {
    jobId: "job-abc123",
    from: "Maya",
    agent: "Ollama",
    prompt: "Review src/lib/vdo.ts for races.",
    hops: 0,
    ts: 42,
  };

  it("builds and parses jobs through wrappers", () => {
    const job = buildCrewAgentJob(jobInput);
    expect(job).toMatchObject({ ...jobInput, origin: "Maya" });
    expect(parseCrewAgentJob(job)).toEqual(job);
    expect(
      parseCrewAgentJob({ dataReceived: { crewAgentJob: job } }),
    ).toEqual(job);
    expect(
      parseCrewAgentResult({
        sendData: {
          crewAgentResult: buildCrewAgentResult({
            jobId: "job-abc123",
            from: "Ollama",
            owner: "Sam",
            text: "No races found.",
            hops: 0,
            ts: 43,
          }),
        },
      })?.text,
    ).toBe("No races found.");
  });

  it("rejects bad ids, empty prompts, over-long fields", () => {
    expect(buildCrewAgentJob({ ...jobInput, jobId: "bad id!" })).toBeNull();
    expect(buildCrewAgentJob({ ...jobInput, prompt: "  " })).toBeNull();
    expect(buildCrewAgentJob({ ...jobInput, agent: "" })).toBeNull();
    expect(parseCrewAgentJob({ jobId: "x".repeat(65) })).toBeNull();
    expect(
      buildCrewAgentResult({
        jobId: "job-1",
        from: "Ollama",
        owner: "Sam",
        text: "",
      }),
    ).toBeNull();
  });

  it("caps hops and carries error instead of text", () => {
    expect(AGENT_JOB_MAX_HOPS).toBe(6);
    expect(buildCrewAgentJob({ ...jobInput, hops: 99 })?.hops).toBe(
      AGENT_JOB_MAX_HOPS,
    );
    expect(buildCrewAgentJob({ ...jobInput, hops: 4 })?.hops).toBe(4);
    const failed = buildCrewAgentResult({
      jobId: "job-1",
      from: "Ollama",
      owner: "Sam",
      text: "ignored",
      error: "The agent endpoint returned HTTP 500.",
      hops: 1,
      ts: 7,
    });
    expect(failed?.error).toContain("HTTP 500");
    expect(failed?.text).toBe("");
  });
});

describe("nextJobAfterResult", () => {
  const base: CrewAgentJob = {
    jobId: "job-1",
    from: "Maya",
    origin: "Maya",
    agent: "Coder",
    prompt: "Write the parser.",
    hops: 0,
    ts: 1,
    chain: [{ agent: "Reviewer", prompt: "Review this parser:" }],
  };

  it("chains to the next agent with previous output embedded", () => {
    const next = nextJobAfterResult(base, "fn parse() {}");
    expect(next?.agent).toBe("Reviewer");
    expect(next?.from).toBe("Coder");
    expect(next?.origin).toBe("Maya");
    expect(next?.hops).toBe(1);
    expect(next?.prompt).toContain("fn parse() {}");
    expect(next?.chain).toBeUndefined();
    expect(next?.jobId).not.toBe("job-1");
  });

  it("stops at hop limit and without a chain", () => {
    expect(nextJobAfterResult({ ...base, hops: AGENT_JOB_MAX_HOPS }, "x")).toBeNull();
    expect(
      nextJobAfterResult({ ...base, chain: undefined }, "x"),
    ).toBeNull();
  });
});

describe("IdDedupe", () => {
  it("records first sightings and evicts FIFO at cap", () => {
    const dedupe = new IdDedupe(2);
    expect(dedupe.add("a")).toBe(true);
    expect(dedupe.add("a")).toBe(false);
    expect(dedupe.add("b")).toBe(true);
    expect(dedupe.add("c")).toBe(true);
    expect(dedupe.has("a")).toBe(false);
    expect(dedupe.add("a")).toBe(true);
  });
});

describe("agent handles", () => {
  it("derives short handles, dropping parentheticals", () => {
    expect(defaultAgentHandle("OpenRouter")).toBe("openrouter");
    expect(defaultAgentHandle("Gemini Free (text)")).toBe("gemini-free");
    expect(defaultAgentHandle("  My  Agent!! ")).toBe("my-agent");
    expect(defaultAgentHandle("")).toBe("agent");
    expect(defaultAgentHandle("A".repeat(50)).length).toBeLessThanOrEqual(24);
  });

  it("validates overrides and falls back to the derived handle", () => {
    expect(normalizeAgentHandle("Gem-Free")).toBe("gem-free");
    expect(normalizeAgentHandle("bad name")).toBe("");
    expect(normalizeAgentHandle("")).toBe("");
    expect(agentHandleFor({ name: "OpenRouter" })).toBe("openrouter");
    expect(agentHandleFor({ name: "OpenRouter", agentHandle: "or" })).toBe("or");
    expect(agentHandleFor({ name: "OpenRouter", agentHandle: "bad!" })).toBe(
      "openrouter",
    );
  });
});

describe("agent result agent metadata", () => {
  it("round-trips optional handle and model fields", () => {
    const result = buildCrewAgentResult({
      jobId: "job-1",
      from: "Ollama PC2",
      owner: "SilverServerT",
      handle: "Ollama-PC2",
      model: "qwen3:8b",
      text: "hello",
      hops: 0,
      ts: 1000,
    });
    expect(result).toMatchObject({
      from: "Ollama PC2",
      owner: "SilverServerT",
      handle: "ollama-pc2",
      model: "qwen3:8b",
    });
    const parsed = parseCrewAgentResult({ sendData: { crewAgentResult: result } });
    expect(parsed).toEqual(result);
    const plain = buildCrewAgentResult({
      jobId: "job-2",
      from: "Ollama",
      owner: "Bob",
      text: "hi",
    });
    expect(plain).not.toHaveProperty("handle");
    expect(plain).not.toHaveProperty("model");
  });
});

describe("agent job targetOwner", () => {
  it("round-trips an optional targetOwner (owner-aware routing)", () => {
    const job = buildCrewAgentJob({
      jobId: "job-owned-1",
      from: "Bob",
      agent: "Cloudflare Workers AI",
      targetOwner: "Alice",
      prompt: "hi",
    });
    expect(job?.targetOwner).toBe("Alice");
    expect(parseCrewAgentJob({ sendData: { crewAgentJob: job } })?.targetOwner).toBe("Alice");
    const noOwner = buildCrewAgentJob({
      jobId: "job-owned-2",
      from: "Bob",
      agent: "Ollama",
      prompt: "hi",
    });
    expect(noOwner).not.toHaveProperty("targetOwner");
  });
});

describe("agent job/result channelId attribution", () => {
  it("round-trips validated channelId on job and result envelopes", () => {
    const job = buildCrewAgentJob({
      jobId: "job-chan-1",
      from: "Bob",
      agent: "Ollama",
      channelId: " general ",
      prompt: "hi",
    });
    expect(job?.channelId).toBe("general");
    expect(parseCrewAgentJob({ sendData: { crewAgentJob: job } })?.channelId).toBe(
      "general",
    );
    const result = buildCrewAgentResult({
      jobId: "job-chan-1",
      from: "Ollama",
      owner: "Alice",
      channelId: "general",
      text: "hello",
    });
    expect(result?.channelId).toBe("general");
    expect(parseCrewAgentResult({ sendData: { crewAgentResult: result } })).toEqual(
      result,
    );
    const noChannel = buildCrewAgentResult({
      jobId: "job-chan-2",
      from: "Ollama",
      owner: "Alice",
      text: "hello",
    });
    expect(noChannel).not.toHaveProperty("channelId");
  });

  it("drops malformed channelIds on build and parse", () => {
    const job = buildCrewAgentJob({
      jobId: "job-chan-3",
      from: "Bob",
      agent: "Ollama",
      channelId: "bad channel!",
      prompt: "hi",
    });
    expect(job).not.toHaveProperty("channelId");
    const parsed = parseCrewAgentJob({
      jobId: "job-chan-4",
      from: "Bob",
      agent: "Ollama",
      channelId: "x".repeat(65),
      prompt: "hi",
    });
    expect(parsed).not.toHaveProperty("channelId");
  });

  it("round-trips the public speech flag on result envelopes", () => {
    const result = buildCrewAgentResult({
      jobId: "job-pub-1",
      from: "Ollama",
      owner: "Alice",
      public: true,
      text: "hello room",
    });
    expect(result?.public).toBe(true);
    expect(parseCrewAgentResult({ sendData: { crewAgentResult: result } })).toEqual(
      result,
    );
    const privateResult = buildCrewAgentResult({
      jobId: "job-pub-2",
      from: "Ollama",
      owner: "Alice",
      text: "just me",
    });
    expect(privateResult).not.toHaveProperty("public");
  });

  it("carries channelId to chained follow-up jobs", () => {
    const base = buildCrewAgentJob({
      jobId: "job-chan-5",
      from: "Bob",
      agent: "Coder",
      channelId: "general",
      prompt: "first",
      chain: [{ agent: "Reviewer", prompt: "review" }],
    });
    const next = base ? nextJobAfterResult(base, "output") : null;
    expect(next?.channelId).toBe("general");
  });
});

describe("nextJobAfterResult prompt budgeting", () => {
  it("keeps previous output when the step prompt is at the max length", () => {
    const base = buildCrewAgentJob({
      jobId: "job-budget-1",
      from: "Owner",
      origin: "peer-1",
      agent: "AgentA",
      channelId: "general",
      prompt: "x".repeat(8192),
      chain: [
        {
          agent: "AgentB",
          prompt: "y".repeat(8192),
        },
      ],
    });
    expect(base).not.toBeNull();
    const next = nextJobAfterResult(base!, "PREVIOUS_OUTPUT_MARKER");
    expect(next).not.toBeNull();
    expect(next!.prompt.length).toBeLessThanOrEqual(8192);
    expect(next!.prompt).toContain("PREVIOUS_OUTPUT_MARKER");
  });
});

describe("agent display names and label matching", () => {
  it("prefers a trimmed valid agentName and falls back to the connection name", () => {
    expect(agentDisplayName({ name: "Ollama PC2" })).toBe("Ollama PC2");
    expect(
      agentDisplayName({ name: "Ollama PC2", agentName: "  Crowly  " }),
    ).toBe("Crowly");
    expect(
      agentDisplayName({ name: "Ollama PC2", agentName: "  " }),
    ).toBe("Ollama PC2");
    expect(
      agentDisplayName({ name: "Ollama PC2", agentName: "Bad\nName" }),
    ).toBe("Ollama PC2");
    expect(
      agentDisplayName({ name: "Ollama PC2", agentName: "x".repeat(61) }),
    ).toBe("Ollama PC2");
  });

  it("derives handles from the agent display name unless explicitly overridden", () => {
    expect(
      agentHandleFor({ name: "Ollama PC2", agentName: "Crowly" }),
    ).toBe("crowly");
    expect(
      agentHandleFor({
        name: "Ollama PC2",
        agentName: "Crowly",
        agentHandle: "crow",
      }),
    ).toBe("crow");
    expect(agentHandleFor({ name: "Ollama PC2", agentHandle: "bad!" })).toBe(
      "ollama-pc2",
    );
  });

  it("matches incoming labels against display name or legacy connection name only", () => {
    const conn = {
      name: "Ollama PC2",
      agentName: "Crowly",
      agentHandle: "crow",
    };
    expect(agentMatchesLabel(conn, "Crowly")).toBe(true);
    expect(agentMatchesLabel(conn, "  crowly  ")).toBe(true);
    expect(agentMatchesLabel(conn, "ollama pc2")).toBe(true);
    expect(agentMatchesLabel(conn, "CROWLY")).toBe(true);
    // Handles are resolved to labels before routing; not matched here.
    expect(agentMatchesLabel(conn, "crow")).toBe(false);
    expect(agentMatchesLabel(conn, "someone else")).toBe(false);
    expect(agentMatchesLabel(conn, "   ")).toBe(false);
    expect(agentMatchesLabel({ name: "Plain Agent" }, "plain agent")).toBe(true);
  });
});

describe("agent result chat visibility", () => {
  it("shows only successful non-empty replies in chat (no error statuses)", () => {
    expect(shouldAppendAgentResult({ text: "Alive and cawing." })).toBe(true);
    expect(
      shouldAppendAgentResult({
        text: "",
        error: "The agent endpoint returned HTTP 402.",
      }),
    ).toBe(false);
    expect(shouldAppendAgentResult({ text: "  " })).toBe(false);
    expect(shouldAppendAgentResult({ text: "ok", error: "HTTP 500" })).toBe(
      false,
    );
  });
});
