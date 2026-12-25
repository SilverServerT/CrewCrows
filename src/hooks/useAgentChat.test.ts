import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "./agentJobRig";
import { classifyPendingModelPickerInput, useAgentChat } from "./useAgentChat";
import { LOCAL_LINEAGE } from "../lib/agentJobAuth";
import { MODEL_PICKER_TTL_MS } from "../lib/agentModelPicker";
import { saveConnections } from "../lib/connections";

describe("classifyPendingModelPickerInput", () => {
  const picker = { channelId: "general", optionCount: 4, ts: 1000 };

  it("consumes valid numeric picks and x/cancel", () => {
    expect(classifyPendingModelPickerInput(picker, "general", "1", 1100)).toEqual({
      action: "consume",
      reply: { kind: "pick", index: 1 },
    });
    expect(classifyPendingModelPickerInput(picker, "general", "4.", 1100)).toEqual({
      action: "consume",
      reply: { kind: "pick", index: 4 },
    });
    expect(classifyPendingModelPickerInput(picker, "general", "x", 1100)).toEqual({
      action: "consume",
      reply: { kind: "cancel" },
    });
    expect(
      classifyPendingModelPickerInput(picker, "general", "cancel", 1100),
    ).toEqual({ action: "consume", reply: { kind: "cancel" } });
  });

  it("does not consume out-of-range numbers and does not extend the TTL", () => {
    const decision = classifyPendingModelPickerInput(
      picker,
      "general",
      "5",
      1100,
    );
    expect(decision).toEqual({ action: "fallthrough", clear: false });
    expect(picker.ts).toBe(1000);
    expect(
      classifyPendingModelPickerInput(picker, "general", "99", 1100),
    ).toEqual({ action: "fallthrough", clear: false });
  });

  it("falls through and clears stale, other-channel, or non-picker input", () => {
    expect(
      classifyPendingModelPickerInput(picker, "voice", "2", 1100),
    ).toEqual({ action: "fallthrough", clear: true });
    expect(
      classifyPendingModelPickerInput(
        picker,
        "general",
        "2",
        1000 + MODEL_PICKER_TTL_MS + 1,
      ),
    ).toEqual({ action: "fallthrough", clear: true });
    expect(
      classifyPendingModelPickerInput(picker, "general", "hello", 1100),
    ).toEqual({ action: "fallthrough", clear: true });
  });
});

describe("routeChat", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    saveConnections([
      {
        id: "own",
        name: "Private",
        kind: "llm",
        url: "http://localhost:11434",
        templateId: "ollama",
        model: "m",
        enabled: true,
      },
    ]);
  });
  afterEach(() => vi.unstubAllGlobals());

  function setup() {
    const dispatchAgentJob = vi.fn();
    const lastAgentAnswerRef: Parameters<typeof useAgentChat>[0]["lastAgentAnswerRef"] =
      { current: {} };
    const { routeChat } = render(() =>
      useAgentChat({
        appendChat: vi.fn(),
        refreshConnections: vi.fn(),
        dispatchAgentJob,
        setMediaNotice: vi.fn(),
        channelIdRef: { current: "general" },
        sessionRef: { current: { displayName: "Alex" } as never },
        sharedAgentsRef: {
          current: [{ agent: "Coder", owner: "Bella", handle: "coder" }],
        },
        lastAgentAnswerRef,
      }),
    );
    return { routeChat, dispatchAgentJob, lastAgentAnswerRef };
  }

  it("asks an own unshared agent and a friend's shared one, as typed by the user", () => {
    const r = setup();
    r.routeChat("@private hi");
    r.routeChat("@coder hello");
    expect(r.dispatchAgentJob.mock.calls).toEqual([
      [LOCAL_LINEAGE, "Private", "hi", "Alex"],
      [LOCAL_LINEAGE, "Coder", "hello", "Bella"],
    ]);
  });

  it("asks every agent once with @crows", () => {
    const r = setup();
    r.routeChat("@crows status?");
    expect(r.dispatchAgentJob.mock.calls.map((c) => [c[0], c[1], c[3]])).toEqual([
      [LOCAL_LINEAGE, "Private", "Alex"],
      [LOCAL_LINEAGE, "Coder", "Bella"],
    ]);
  });

  it("sends a follow-up question to the agent that just answered", () => {
    const r = setup();
    r.routeChat("why is that?");
    expect(r.dispatchAgentJob).not.toHaveBeenCalled();
    r.lastAgentAnswerRef.current.general = { agent: "Coder", owner: "Bella", ts: Date.now() };
    r.routeChat("why is that?");
    expect(r.dispatchAgentJob.mock.calls).toEqual([
      [LOCAL_LINEAGE, "Coder", "why is that?", "Bella"],
    ]);
  });
});
