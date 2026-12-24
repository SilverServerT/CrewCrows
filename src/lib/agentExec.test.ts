import { describe, expect, it } from "vitest";
import { CHAT_AGENT_RULES } from "./agentIdentity";
import { AgentExecError, runAgentJob } from "./agentExec";

describe("runAgentJob", () => {
  it("posts Ollama chat with think disabled and returns content", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const text = await runAgentJob(
      {
        baseUrl: "http://localhost:11434/",
        model: "qwen3.5:9b",
        prompt: "hello?",
      },
      {
        fetchFn: async (url, init) => {
          calls.push({ url: String(url), init });
          return {
            ok: true,
            status: 200,
            json: async () => ({ message: { content: "hi there" } }),
          } as unknown as Response;
        },
      },
    );
    expect(text).toBe("hi there");
    expect(calls[0]?.url).toBe("http://localhost:11434/api/chat");
    const body = JSON.parse(String(calls[0]?.init?.body)) as Record<
      string,
      unknown
    >;
    expect(body.model).toBe("qwen3.5:9b");
    expect(body.think).toBe(false);
    expect(body.stream).toBe(false);
    expect(calls[0]?.init?.credentials).toBe("omit");
  });

  it("maps HTTP errors, empty answers, and unreadable bodies", async () => {
    await expect(
      runAgentJob(
        { baseUrl: "http://x", model: "m", prompt: "p" },
        {
          fetchFn: async () =>
            ({ ok: false, status: 500, json: async () => ({}) }) as Response,
        },
      ),
    ).rejects.toMatchObject({ code: "http", status: 500 });

    await expect(
      runAgentJob(
        { baseUrl: "http://x", model: "m", prompt: "p" },
        {
          fetchFn: async () =>
            ({
              ok: true,
              status: 200,
              json: async () => ({ message: { content: "  " } }),
            }) as unknown as Response,
        },
      ),
    ).rejects.toMatchObject({ code: "empty" });

    await expect(
      runAgentJob(
        { baseUrl: "http://x", model: "m", prompt: "p" },
        {
          fetchFn: async () =>
            ({
              ok: true,
              status: 200,
              json: async () => {
                throw new SyntaxError("bad json");
              },
            }) as unknown as Response,
        },
      ),
    ).rejects.toMatchObject({ code: "bad-response" });
  });

  it("maps abort to timeout and other failures to network", async () => {
    const hanging = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      })) as typeof fetch;
    await expect(
      runAgentJob(
        { baseUrl: "http://x", model: "m", prompt: "p" },
        { fetchFn: hanging, timeoutMs: 10 },
      ),
    ).rejects.toBeInstanceOf(AgentExecError);

    await expect(
      runAgentJob(
        { baseUrl: "http://x", model: "m", prompt: "p" },
        {
          fetchFn: async () => {
            throw new TypeError("Failed to fetch");
          },
        },
      ),
    ).rejects.toMatchObject({ code: "network" });
  });
});

describe("runAgentJob identity", () => {
  it("always sends the chat rules, with the identity when a name or crew is provided", async () => {
    const withIdentity = async (input: {
      agentName?: string;
      crewName?: string;
    }) => {
      const calls: Array<{ body: Record<string, unknown> }> = [];
      await runAgentJob(
        {
          baseUrl: "http://localhost:11434",
          model: "qwen3",
          prompt: "hello",
          ...input,
        },
        {
          fetchFn: async (_url, init) => {
            calls.push({
              body: JSON.parse(String(init?.body)) as Record<string, unknown>,
            });
            return {
              ok: true,
              status: 200,
              json: async () => ({ message: { content: "hi" } }),
            } as unknown as Response;
          },
        },
      );
      return calls[0]?.body;
    };

    expect(await withIdentity({})).toEqual({
      model: "qwen3",
      stream: false,
      think: false,
      messages: [
        { role: "system", content: CHAT_AGENT_RULES },
        { role: "user", content: "hello" },
      ],
    });

    const identified = await withIdentity({
      agentName: "Crowly",
      crewName: "Night Watch",
    });
    expect(identified?.messages).toEqual([
      {
        role: "system",
        content: `You are a Crow named Crowly and are part of the Crow Crew "Night Watch".\n\n${CHAT_AGENT_RULES}`,
      },
      { role: "user", content: "hello" },
    ]);
  });
});
