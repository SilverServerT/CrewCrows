import { describe, expect, it, vi } from "vitest";
import { runClaudeCodeJob, type ClaudeCodeBridge } from "./claudeCode";

const request = { connectionId: "c", jobId: "j", prompt: "p" };

function bridge(result: Awaited<ReturnType<ClaudeCodeBridge["claudeCodeRun"]>>) {
  return {
    claudeCodeRun: vi.fn(async () => result),
    claudeCodeCancel: vi.fn(async () => {}),
  };
}

describe("runClaudeCodeJob", () => {
  it("returns the answer, or the main process's fixed error text", async () => {
    await expect(
      runClaudeCodeJob(request, { bridge: bridge({ ok: true, text: "hi" }) }),
    ).resolves.toBe("hi");
    await expect(
      runClaudeCodeJob(request, {
        bridge: bridge({ ok: false, code: "busy", error: "Busy." }),
      }),
    ).rejects.toThrow("Busy.");
  });

  it("starts nothing when ended before the start", async () => {
    const fake = bridge({ ok: true, text: "hi" });
    const signal = AbortSignal.abort();
    await expect(runClaudeCodeJob(request, { bridge: fake, signal })).rejects.toThrow();
    expect(fake.claudeCodeRun).not.toHaveBeenCalled();
  });

  it("cancels in main when ended while running", async () => {
    const controller = new AbortController();
    const fake = bridge({ ok: true, text: "late" });
    fake.claudeCodeRun.mockImplementation(async () => {
      controller.abort();
      return { ok: true, text: "late" };
    });
    await expect(
      runClaudeCodeJob(request, { bridge: fake, signal: controller.signal }),
    ).rejects.toThrow();
    expect(fake.claudeCodeCancel).toHaveBeenCalledWith("j");
  });

  it("explains itself without the desktop app", async () => {
    await expect(runClaudeCodeJob(request)).rejects.toThrow(/desktop app/);
  });
});
