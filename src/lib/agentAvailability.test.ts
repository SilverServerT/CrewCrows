import { describe, expect, it } from "vitest";
import type { ConnectionEntry } from "./connections";
import { buildSharedAgentDetail, SHARED_AGENT_FRESH_MS } from "./sharedAgents";
import {
  connectionAvailability,
  knownPeerAgents,
  localConnectionAvailability,
  peerAnnouncementAvailability,
} from "./agentAvailability";

const baseInput = {
  enabled: true,
  runnable: true,
  requiresSecret: false,
  hasSecret: false,
  model: "gpt-x",
  allowsEmptyModel: false,
};

function conn(
  over: Partial<ConnectionEntry> & Pick<ConnectionEntry, "id" | "name" | "url">,
): ConnectionEntry {
  return { kind: "llm", ...over };
}

describe("localConnectionAvailability", () => {
  it("is online when every requirement is met", () => {
    expect(localConnectionAvailability(baseInput)).toEqual({ online: true });
  });

  it("reports paused before anything else", () => {
    expect(
      localConnectionAvailability({
        ...baseInput,
        enabled: false,
        runnable: false,
        requiresSecret: true,
        hasSecret: false,
        model: "",
      }),
    ).toEqual({ online: false, reason: "Paused (switched off)" });
  });

  it("reports not runnable before secret/model checks", () => {
    expect(
      localConnectionAvailability({
        ...baseInput,
        runnable: false,
        requiresSecret: true,
        hasSecret: false,
        model: "",
      }),
    ).toEqual({ online: false, reason: "Not runnable yet" });
  });

  it("reports a missing API key only when the provider requires one", () => {
    expect(
      localConnectionAvailability({
        ...baseInput,
        requiresSecret: true,
        hasSecret: false,
        model: "",
      }),
    ).toEqual({ online: false, reason: "No API key saved" });
    expect(
      localConnectionAvailability({
        ...baseInput,
        requiresSecret: false,
        hasSecret: false,
      }),
    ).toEqual({ online: true });
  });

  it("reports a missing model unless empty models are allowed", () => {
    expect(
      localConnectionAvailability({ ...baseInput, model: "   " }),
    ).toEqual({ online: false, reason: "No model selected" });
    expect(
      localConnectionAvailability({
        ...baseInput,
        model: "",
        allowsEmptyModel: true,
      }),
    ).toEqual({ online: true });
    expect(
      localConnectionAvailability({
        ...baseInput,
        model: undefined,
        allowsEmptyModel: true,
      }),
    ).toEqual({ online: true });
  });
});

describe("connectionAvailability", () => {
  it("treats Ollama as online without a secret once a model is set", () => {
    expect(
      connectionAvailability(
        conn({
          id: "o",
          name: "Ollama",
          url: "http://localhost:11434",
          templateId: "ollama",
          model: "qwen3:8b",
        }),
        false,
      ),
    ).toEqual({ online: true });
  });

  it("requires a saved key for bearer providers", () => {
    const openai = conn({
      id: "oai",
      name: "OpenAI",
      url: "https://api.openai.com/v1",
      templateId: "openai",
      model: "gpt-4.1-mini",
    });
    expect(connectionAvailability(openai, false)).toEqual({
      online: false,
      reason: "No API key saved",
    });
    expect(connectionAvailability(openai, true)).toEqual({ online: true });
  });

  it("requires a model on openai-compatible providers", () => {
    expect(
      connectionAvailability(
        conn({
          id: "oai",
          name: "OpenAI",
          url: "https://api.openai.com/v1",
          templateId: "openai",
          model: "  ",
        }),
        true,
      ),
    ).toEqual({ online: false, reason: "No model selected" });
  });

  it("allows OpenCode with an empty model when key saved", () => {
    const opencode = conn({
      id: "oc",
      name: "OpenCode",
      url: "http://localhost:4096",
      kind: "agent",
      templateId: "opencode",
    });
    expect(connectionAvailability(opencode, true)).toEqual({ online: true });
    expect(connectionAvailability(opencode, false)).toEqual({
      online: false,
      reason: "No API key saved",
    });
  });

  it("reports paused and non-runnable connections", () => {
    const disabled = conn({
      id: "d",
      name: "Disabled",
      url: "https://api.openai.com/v1",
      templateId: "openai",
      model: "gpt",
      enabled: false,
    });
    expect(connectionAvailability(disabled, true)).toEqual({
      online: false,
      reason: "Paused (switched off)",
    });
    const bareAgent = conn({
      id: "a",
      name: "Bare Agent",
      url: "https://agent.example",
      kind: "agent",
    });
    expect(connectionAvailability(bareAgent, true)).toEqual({
      online: false,
      reason: "Not runnable yet",
    });
  });
});

describe("peerAnnouncementAvailability", () => {
  const now = 1_700_000_000_000;

  it("is online inside the freshness window including the boundary", () => {
    expect(
      peerAnnouncementAvailability(now, now),
    ).toEqual({ online: true });
    expect(
      peerAnnouncementAvailability(now - SHARED_AGENT_FRESH_MS, now),
    ).toEqual({ online: true });
  });

  it("is offline one millisecond past the freshness window", () => {
    expect(
      peerAnnouncementAvailability(now - SHARED_AGENT_FRESH_MS - 1, now),
    ).toEqual({
      online: false,
      reason: "Offline — owner not available",
    });
  });

  it("respects a custom freshness window and rejects non-finite timestamps", () => {
    expect(peerAnnouncementAvailability(now - 500, now, 1000)).toEqual({
      online: true,
    });
    expect(peerAnnouncementAvailability(now - 1001, now, 1000)).toEqual({
      online: false,
      reason: "Offline — owner not available",
    });
    expect(peerAnnouncementAvailability(Number.NaN, now)).toEqual({
      online: false,
      reason: "Offline — owner not available",
    });
  });
});

describe("knownPeerAgents", () => {
  const now = 1_700_000_000_000;

  it("parses fresh and stale announcements and marks staleness", () => {
    const agents = knownPeerAgents(
      [
        {
          owner: "Alice",
          detail: buildSharedAgentDetail({
            name: "Gemini Free",
            handle: "gf",
            model: "gemini-flash",
          }),
          ts: now - 1000,
        },
        {
          owner: "Bob",
          detail: buildSharedAgentDetail({ name: "Old Agent", handle: "oa" }),
          ts: now - SHARED_AGENT_FRESH_MS - 1,
        },
      ],
      now,
    );
    expect(agents).toEqual([
      {
        agent: "Gemini Free",
        owner: "Alice",
        handle: "gf",
        model: "gemini-flash",
        online: true,
      },
      {
        agent: "Old Agent",
        owner: "Bob",
        handle: "oa",
        online: false,
        reason: "Offline — owner not available",
      },
    ]);
  });

  it("dedupes by owner+agent case-insensitively keeping the newest ts", () => {
    const agents = knownPeerAgents(
      [
        {
          owner: "Alice",
          detail: buildSharedAgentDetail({
            name: "Coder",
            handle: "old",
            model: "old-model",
          }),
          ts: now - 10_000,
        },
        {
          owner: "alice",
          detail: buildSharedAgentDetail({
            name: "coder",
            handle: "new",
            model: "new-model",
          }),
          ts: now - 1000,
        },
        {
          owner: "Bob",
          detail: buildSharedAgentDetail({ name: "Coder", handle: "bc" }),
          ts: now - 500,
        },
      ],
      now,
    );
    expect(agents).toHaveLength(2);
    const alice = agents.find((a) => a.owner.toLowerCase() === "alice");
    expect(alice).toEqual({
      agent: "coder",
      owner: "alice",
      handle: "new",
      model: "new-model",
      online: true,
    });
    const bob = agents.find((a) => a.owner === "Bob");
    expect(bob?.handle).toBe("bc");
  });

  it("ignores older announcements arriving after newer ones", () => {
    const agents = knownPeerAgents(
      [
        {
          owner: "Alice",
          detail: buildSharedAgentDetail({ name: "Agent", handle: "new" }),
          ts: now - 100,
        },
        {
          owner: "Alice",
          detail: buildSharedAgentDetail({ name: "Agent", handle: "old" }),
          ts: now - 5000,
        },
      ],
      now,
    );
    expect(agents).toHaveLength(1);
    expect(agents[0]?.handle).toBe("new");
  });

  it("drops malformed, unowned, and non-finite entries", () => {
    const agents = knownPeerAgents(
      [
        { owner: "Alice", detail: "working", ts: now },
        { owner: "", detail: "shared:Coder · @c", ts: now },
        { owner: "Bob", detail: "shared:Coder · @c", ts: Number.NaN },
        { owner: "Cara", detail: "shared:Cara Agent · @ca", ts: now },
      ],
      now,
    );
    expect(agents.map((a) => `${a.owner}/${a.agent}`)).toEqual([
      "Cara/Cara Agent",
    ]);
  });

  it("dedupes renames by stable agentId keeping the newest name and preserves agentId", () => {
    const agents = knownPeerAgents(
      [
        {
          owner: "Alice",
          detail: buildSharedAgentDetail({
            name: "Builder",
            handle: "builder",
            model: "qwen3:8b",
            agentId: "conn-1",
          }),
          ts: now - 5000,
        },
        {
          owner: "Alice",
          detail: buildSharedAgentDetail({
            name: "Crowbert",
            handle: "crowbert",
            model: "qwen3:8b",
            agentId: "conn-1",
          }),
          ts: now - 1000,
        },
      ],
      now,
    );
    expect(agents).toEqual([
      {
        agent: "Crowbert",
        owner: "Alice",
        handle: "crowbert",
        model: "qwen3:8b",
        agentId: "conn-1",
        online: true,
      },
    ]);
  });
});
