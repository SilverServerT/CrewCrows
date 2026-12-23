import { describe, expect, it } from "vitest";
import type { ConnectionEntry } from "./connections";
import {
  buildSharedAgentDetail,
  mergeSharedAgents,
  parseSharedAgentDetail,
  sharedConnectionsForCrew,
  SHARED_AGENT_DETAIL_MAX_LENGTH,
  SHARED_AGENT_FRESH_MS,
} from "./sharedAgents";

function conn(
  over: Partial<ConnectionEntry> & Pick<ConnectionEntry, "id" | "name" | "url">,
): ConnectionEntry {
  return { kind: "llm", ...over };
}

describe("buildSharedAgentDetail / parseSharedAgentDetail", () => {
  it("builds a plain announcement with derived or explicit handle", () => {
    expect(buildSharedAgentDetail({ name: "Gemini Free" })).toBe(
      "shared:Gemini Free · @gemini-free",
    );
    expect(
      buildSharedAgentDetail({ name: "Gemini Free", handle: "  GF " }),
    ).toBe("shared:Gemini Free · @gf");
  });

  it("appends a model and round-trips models with dots and @cf paths", () => {
    const cf = buildSharedAgentDetail({
      name: "Cloudflare",
      handle: "cf",
      model: " @cf/meta/llama-3.1-8b-instruct ",
    });
    expect(cf).toBe(
      "shared:Cloudflare · @cf · @cf/meta/llama-3.1-8b-instruct",
    );
    expect(parseSharedAgentDetail(cf)).toEqual({
      agent: "Cloudflare",
      handle: "cf",
      model: "@cf/meta/llama-3.1-8b-instruct",
    });

    const dotted = buildSharedAgentDetail({
      name: "OpenAI",
      handle: "oai",
      model: "openai/gpt-4.1-mini",
    });
    expect(parseSharedAgentDetail(dotted)).toEqual({
      agent: "OpenAI",
      handle: "oai",
      model: "openai/gpt-4.1-mini",
    });
  });

  it("omits a blank model", () => {
    const detail = buildSharedAgentDetail({
      name: "Gemini",
      handle: "g",
      model: "   ",
    });
    expect(detail).toBe("shared:Gemini · @g");
    expect(parseSharedAgentDetail(detail)).toEqual({
      agent: "Gemini",
      handle: "g",
    });
  });

  it("tolerates legacy announcements without handle or model", () => {
    expect(parseSharedAgentDetail("shared:Gemini Free")).toEqual({
      agent: "Gemini Free",
      handle: "gemini-free",
    });
    expect(parseSharedAgentDetail("shared:Gemini Free · @gf")).toEqual({
      agent: "Gemini Free",
      handle: "gf",
    });
  });

  it("rejects non-shared or empty details", () => {
    expect(parseSharedAgentDetail("")).toBeNull();
    expect(parseSharedAgentDetail("working")).toBeNull();
    expect(parseSharedAgentDetail("shared:")).toBeNull();
    expect(parseSharedAgentDetail("shared:   · @x")).toBeNull();
    expect(parseSharedAgentDetail("shared:Gemini · not-a-handle!")).toEqual({
      agent: "Gemini",
      handle: "gemini",
    });
  });

  it("caps the detail at 140 chars by trimming only the model tail", () => {
    const model = "m".repeat(300);
    const detail = buildSharedAgentDetail({
      name: "Long Model",
      handle: "lm",
      model,
    });
    expect(detail.length).toBe(SHARED_AGENT_DETAIL_MAX_LENGTH);
    expect(detail.startsWith("shared:Long Model · @lm · m")).toBe(true);
    const parsed = parseSharedAgentDetail(detail);
    expect(parsed?.agent).toBe("Long Model");
    expect(parsed?.handle).toBe("lm");
    expect(parsed?.model?.length).toBeGreaterThan(0);
    expect(model.startsWith(parsed!.model!)).toBe(true);
  });

  it("keeps an over-long name parseable within the cap", () => {
    const detail = buildSharedAgentDetail({
      name: "N".repeat(300),
      handle: "or",
    });
    expect(detail.length).toBeLessThanOrEqual(SHARED_AGENT_DETAIL_MAX_LENGTH);
    const parsed = parseSharedAgentDetail(detail);
    expect(parsed).not.toBeNull();
    expect(parsed?.handle).toBe("or");
    expect(parsed?.agent.length).toBeGreaterThan(0);
  });
});

describe("sharedConnectionsForCrew", () => {
  const list: ConnectionEntry[] = [
    conn({
      id: "any",
      name: "Any Crew",
      url: "https://any.example/v1",
      shared: true,
    }),
    conn({
      id: "crew-a",
      name: "Crew A Agent",
      url: "https://a.example/v1",
      shared: true,
      crewId: "crew-a",
    }),
    conn({
      id: "not-shared",
      name: "Not Shared",
      url: "https://ns.example/v1",
    }),
    conn({
      id: "off",
      name: "Off",
      url: "https://off.example/v1",
      shared: false,
    }),
    conn({
      id: "disabled",
      name: "Disabled",
      url: "https://dis.example/v1",
      shared: true,
      enabled: false,
    }),
    conn({
      id: "web",
      name: "Web",
      url: "https://web.example/",
      kind: "web",
      shared: true,
    }),
    conn({
      id: "agent-opencode",
      name: "OpenCode",
      url: "https://oc.example",
      kind: "agent",
      templateId: "opencode",
      shared: true,
    }),
    conn({
      id: "agent-bare",
      name: "Bare Agent",
      url: "https://bare.example",
      kind: "agent",
      shared: true,
    }),
    conn({
      id: "llm-mcp",
      name: "MCPish",
      url: "https://mcp.example",
      kind: "llm",
      templateId: "mcp-generic",
      shared: true,
    }),
  ];

  it("keeps only enabled, runnable, opted-in llm/agent connections", () => {
    const ids = sharedConnectionsForCrew(list).map((c) => c.id);
    expect(ids).toEqual(["any", "crew-a", "agent-opencode"]);
  });

  it("scopes to a crew id while keeping unscoped connections", () => {
    expect(sharedConnectionsForCrew(list, "crew-a").map((c) => c.id)).toEqual([
      "any",
      "crew-a",
      "agent-opencode",
    ]);
    expect(sharedConnectionsForCrew(list, "crew-b").map((c) => c.id)).toEqual([
      "any",
      "agent-opencode",
    ]);
  });
});

describe("mergeSharedAgents", () => {
  const now = 1_700_000_000_000;
  const detail = (name: string, handle: string, model?: string) =>
    buildSharedAgentDetail({ name, handle, model });

  it("includes own entries first with local: true and derived handles", () => {
    const merged = mergeSharedAgents(
      [
        { owner: "Me", agent: "Gemini Free" },
        { owner: "Me", agent: "OpenRouter", handle: "OR", model: "  m1 " },
      ],
      [],
      { now },
    );
    expect(merged).toEqual([
      {
        agent: "Gemini Free",
        owner: "Me",
        handle: "gemini-free",
        local: true,
      },
      {
        agent: "OpenRouter",
        owner: "Me",
        handle: "or",
        model: "m1",
        local: true,
      },
    ]);
  });

  it("filters stale announcements using the default 5-minute window", () => {
    const fresh = detail("Fresh", "fresh", "m");
    const merged = mergeSharedAgents(
      [],
      [
        { owner: "Maya", detail: fresh, ts: now - 1000 },
        {
          owner: "Old",
          detail: detail("Old", "old"),
          ts: now - SHARED_AGENT_FRESH_MS - 1,
        },
      ],
      { now },
    );
    expect(merged).toEqual([
      { agent: "Fresh", owner: "Maya", handle: "fresh", model: "m" },
    ]);
  });

  it("honors a custom freshness window and now", () => {
    const announcement = {
      owner: "Maya",
      detail: detail("Fresh", "fresh"),
      ts: 1000,
    };
    expect(
      mergeSharedAgents([], [announcement], { freshnessMs: 500, now: 1400 }),
    ).toHaveLength(1);
    expect(
      mergeSharedAgents([], [announcement], { freshnessMs: 500, now: 1600 }),
    ).toHaveLength(0);
  });

  it("dedupes case-insensitively by owner+agent, preserving same names from different owners", () => {
    const merged = mergeSharedAgents(
      [
        { owner: "Me", agent: "Gemini Free", handle: "mine" },
        { owner: "me", agent: "gemini free", handle: "duplicate-own" },
      ],
      [
        {
          owner: "Maya",
          detail: detail("gemini free", "theirs"),
          ts: now,
        },
        {
          owner: "Maya",
          detail: detail("Other", "other"),
          ts: now,
        },
        {
          owner: "Leo",
          detail: detail("other", "dup"),
          ts: now,
        },
        {
          owner: "Me",
          detail: detail("Gemini Free", "override-own"),
          ts: now,
        },
      ],
      { now },
    );
    expect(merged).toEqual([
      {
        agent: "Gemini Free",
        owner: "Me",
        handle: "mine",
        local: true,
      },
      { agent: "gemini free", owner: "Maya", handle: "theirs" },
      { agent: "Other", owner: "Maya", handle: "other" },
      { agent: "other", owner: "Leo", handle: "dup" },
    ]);
  });

  it("parses legacy peer announcements and skips invalid entries", () => {
    const merged = mergeSharedAgents(
      [],
      [
        { owner: "Maya", detail: "shared:Legacy", ts: now },
        {
          owner: "Maya",
          detail: "shared:With Handle · @wh",
          ts: now,
        },
        { owner: "Maya", detail: "working on it", ts: now },
        { owner: "", detail: detail("NoOwner", "no"), ts: now },
        { owner: "BadTs", detail: detail("BadTs", "bt"), ts: Number.NaN },
      ],
      { now },
    );
    expect(merged).toEqual([
      { agent: "Legacy", owner: "Maya", handle: "legacy" },
      { agent: "With Handle", owner: "Maya", handle: "wh" },
    ]);
  });
});
