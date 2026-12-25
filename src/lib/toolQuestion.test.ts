import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createToolQuestions, describeToolArgs, TOOL_QUESTION_LIMIT_MS } from "./toolQuestion";

const question = (tool: string) => ({ agent: "Open", server: "Home", tool, args: {} });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("the question before a tool is used", () => {
  it("asks one at a time and gives each its own answer", async () => {
    const q = createToolQuestions();
    const first = q.ask(question("light"));
    const second = q.ask(question("door"));
    expect(q.current()?.tool).toBe("light");
    vi.advanceTimersByTime(1000);
    q.answer("once");
    expect(await first).toBe("once");
    expect(q.current()?.tool).toBe("door");
    q.answer("no");
    expect(await second).toBe("no");
    expect(q.current()).toBeNull();
  });

  it("does not take a double click as a yes to the next question", async () => {
    const q = createToolQuestions();
    void q.ask(question("light"));
    void q.ask(question("door"));
    vi.advanceTimersByTime(1000);
    q.answer("once");
    q.answer("once");
    expect(q.current()?.tool).toBe("door");
  });

  it("is a no without an answer, after the job ended or the crew was left", async () => {
    const q = createToolQuestions();
    const late = q.ask(question("light"));
    vi.advanceTimersByTime(TOOL_QUESTION_LIMIT_MS);
    expect(await late).toBe("no");

    const job = new AbortController();
    const ended = q.ask(question("light"), job.signal);
    job.abort();
    expect(await ended).toBe("no");
    expect(q.current()).toBeNull();

    const left = q.ask(question("light"));
    q.close();
    expect(await left).toBe("no");
    expect(await q.ask(question("light"))).toBe("no");
  });
});

describe("describeToolArgs", () => {
  it("shows what is sent, hidden characters included", () => {
    expect(describeToolArgs({ to: "Bella\u202e" })).toContain("Bella\\u{202e}");
    expect(describeToolArgs(undefined)).toBe("Nothing is sent along.");
  });

  it("says how much is left out", () => {
    expect(describeToolArgs({ text: "x".repeat(9000) })).toMatch(/more characters, not shown\.$/);
  });
});
