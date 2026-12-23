import { describe, expect, it } from "vitest";
import { classifyPendingModelPickerInput } from "./useAgentChat";
import { MODEL_PICKER_TTL_MS } from "../lib/agentModelPicker";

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
