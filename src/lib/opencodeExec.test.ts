import { beforeEach, describe, expect, it } from "vitest";
import {
  clearOpenCodeSessionCache,
  runOpenCodeJob,
} from "./opencodeExec";
import { runAgentJobForConnection } from "./agentRunner";

type Call = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
};

type MockResult = { status: number; body?: unknown; raw?: string };

function makeFetch(handler: (call: Call) => MockResult) {
  const calls: Call[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    if (init?.headers && typeof init.headers === "object") {
      for (const [k, v] of Object.entries(
        init.headers as Record<string, string>,
      )) {
        headers[k] = v;
      }
    }
    const call: Call = {
      url: String(input),
      method: String(init?.method ?? "GET"),
      headers,
      ...(typeof init?.body === "string" ? { body: init.body } : {}),
    };
    calls.push(call);
    const result = handler(call);
    const text =
      result.raw !== undefined ? result.raw : JSON.stringify(result.body ?? {});
    return {
      status: result.status,
      ok: result.status >= 200 && result.status < 300,
      text: async () => text,
    } as unknown as Response;
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

function basicAuth(secret: string): string {
  return `Basic ${btoa(`opencode:${secret}`)}`;
}

function v2Messages(
  promptCount: number,
  answer: string,
  extra: Record<string, unknown> = {},
) {
  const userCreated = promptCount * 1000;
  return {
    data: [
      {
        id: `msg_i${promptCount}`,
        type: "idle",
        outcome: "succeeded",
        time: { created: userCreated + 30 },
        ...extra,
      },
      {
        id: `msg_a${promptCount}`,
        type: "assistant",
        time: { created: userCreated + 10 },
        content: [
          { type: "reasoning", text: "hidden reasoning" },
          { type: "text", text: answer },
        ],
      },
      {
        id: `msg_u${promptCount}`,
        type: "user",
        time: { created: userCreated },
        text: `prompt ${promptCount}`,
      },
    ],
  };
}

beforeEach(() => {
  clearOpenCodeSessionCache();
});

describe("runOpenCodeJob: v2 flow", () => {
  it("creates a session, sends Basic auth, polls messages, and reuses the session", async () => {
    let sessionCreated = 0;
    let promptCount = 0;
    const { fetchFn, calls } = makeFetch((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/info")) {
        return { status: 200, body: { version: "2.4.2", pid: 42 } };
      }
      if (call.method === "POST" && call.url.endsWith("/api/session")) {
        sessionCreated += 1;
        return { status: 200, body: { data: { id: "ses_1" } } };
      }
      if (
        call.method === "POST" &&
        call.url.includes("/api/session/ses_1/prompt")
      ) {
        promptCount += 1;
        return {
          status: 200,
          body: {
            data: {
              id: `msg_u${promptCount}`,
              sessionID: "ses_1",
              type: "user",
              time: { created: promptCount * 1000 },
            },
          },
        };
      }
      if (call.url.includes("/api/session/ses_1/permission")) {
        return { status: 200, body: { data: [] } };
      }
      if (call.url.includes("/api/session/ses_1/message")) {
        return {
          status: 200,
          body: v2Messages(promptCount, `answer ${promptCount}`),
        };
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });

    const deps = { fetchFn, pollIntervalMs: 1 };
    const first = await runOpenCodeJob(
      {
        baseUrl: "http://127.0.0.1:4096/",
        connectionId: "conn-1",
        provenance: "local",
        prompt: "first",
        secret: "pw",
      },
      deps,
    );
    expect(first).toBe("answer 1");

    const second = await runOpenCodeJob(
      {
        baseUrl: "http://127.0.0.1:4096/",
        connectionId: "conn-1",
        provenance: "local",
        prompt: "second",
        secret: "pw",
      },
      deps,
    );
    expect(second).toBe("answer 2");
    expect(sessionCreated).toBe(1);

    const createCall = calls.find(
      (c) => c.method === "POST" && c.url.endsWith("/api/session"),
    );
    expect(createCall?.headers.Authorization).toBe(basicAuth("pw"));
    expect(createCall?.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(String(createCall?.body))).toEqual({
      title: "Crew shared agent",
    });

    const promptCalls = calls.filter((c) => c.url.endsWith("/prompt"));
    expect(promptCalls).toHaveLength(2);
    expect(JSON.parse(String(promptCalls[0]?.body))).toEqual({
      text: "first",
    });

    const infoCalls = calls.filter((c) => c.url.endsWith("/api/info"));
    expect(infoCalls).toHaveLength(1);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("dispatches through the connection runner and allows an empty OpenCode model", async () => {
    let promptCount = 0;
    const { fetchFn, calls } = makeFetch((call) => {
      if (call.url.endsWith("/api/info")) {
        return { status: 200, body: { version: "2.4.2" } };
      }
      if (call.method === "POST" && call.url.endsWith("/api/session")) {
        return { status: 200, body: { data: { id: "ses_dispatch" } } };
      }
      if (call.url.includes("/api/session/ses_dispatch/prompt")) {
        promptCount += 1;
        return {
          status: 200,
          body: {
            data: {
              id: `msg_u${promptCount}`,
              time: { created: promptCount * 1000 },
            },
          },
        };
      }
      if (call.url.includes("/api/session/ses_dispatch/permission")) {
        return { status: 200, body: { data: [] } };
      }
      if (call.url.includes("/api/session/ses_dispatch/message")) {
        return {
          status: 200,
          body: v2Messages(promptCount, "dispatched"),
        };
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });

    const text = await runAgentJobForConnection(
      {
        connection: {
          id: "oc-conn",
          name: "OpenCode",
          kind: "agent",
          url: "http://127.0.0.1:4096",
          templateId: "opencode",
        },
        secret: { secret: "pw" },
        prompt: "hello",
      },
      { fetchFn, pollIntervalMs: 1 },
    );
    expect(text).toBe("dispatched");
    const createCall = calls.find(
      (c) => c.method === "POST" && c.url.endsWith("/api/session"),
    );
    expect(JSON.parse(String(createCall?.body))).toEqual({
      title: "Crew shared agent",
    });
    expect(createCall?.headers.Authorization).toBe(basicAuth("pw"));
  });

  it("recreates a stale cached session when prompt answers 404", async () => {
    let promptCount = 0;
    let sessionCreated = 0;
    let stale = false;
    const { fetchFn } = makeFetch((call) => {
      if (call.url.endsWith("/api/info")) {
        return { status: 200, body: { version: "2.4.2" } };
      }
      if (call.method === "POST" && call.url.endsWith("/api/session")) {
        sessionCreated += 1;
        return {
          status: 200,
          body: { data: { id: `ses_${sessionCreated}` } },
        };
      }
      if (call.url.includes("/api/session/ses_1/prompt")) {
        if (stale) {
          return { status: 404, body: { _tag: "SessionNotFoundError" } };
        }
        promptCount += 1;
        return {
          status: 200,
          body: {
            data: {
              id: `msg_u${promptCount}`,
              time: { created: promptCount * 1000 },
            },
          },
        };
      }
      if (call.url.includes("/api/session/ses_2/prompt")) {
        promptCount += 1;
        return {
          status: 200,
          body: {
            data: {
              id: `msg_u${promptCount}`,
              time: { created: promptCount * 1000 },
            },
          },
        };
      }
      if (call.url.includes("/api/session/ses_1/permission")) {
        return { status: 200, body: { data: [] } };
      }
      if (call.url.includes("/api/session/ses_2/permission")) {
        return { status: 200, body: { data: [] } };
      }
      if (call.url.includes("/api/session/ses_1/message")) {
        return {
          status: 200,
          body: v2Messages(promptCount, "first session"),
        };
      }
      if (call.url.includes("/api/session/ses_2/message")) {
        return {
          status: 200,
          body: v2Messages(promptCount, "fresh session"),
        };
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });

    const deps = { fetchFn, pollIntervalMs: 1 };
    const first = await runOpenCodeJob(
      {
        baseUrl: "http://127.0.0.1:4096",
        connectionId: "stale-conn",
        provenance: "local",
        prompt: "hello",
        secret: "pw",
      },
      deps,
    );
    expect(first).toBe("first session");
    expect(sessionCreated).toBe(1);

    // The cached ses_1 is now stale (server restarted/deleted it).
    stale = true;
    const text = await runOpenCodeJob(
      {
        baseUrl: "http://127.0.0.1:4096",
        connectionId: "stale-conn",
        provenance: "local",
        prompt: "hello again",
        secret: "pw",
      },
      deps,
    );
    expect(text).toBe("fresh session");
    expect(sessionCreated).toBe(2);
  });

  it("resolves and switches the configured model", async () => {
    let promptCount = 0;
    const { fetchFn, calls } = makeFetch((call) => {
      if (call.url.endsWith("/api/info")) {
        return { status: 200, body: { version: "2.4.2" } };
      }
      if (call.url.endsWith("/api/model")) {
        return {
          status: 200,
          body: {
            data: [
              {
                id: "big-pickle",
                modelID: "big-pickle",
                providerID: "opencode",
              },
            ],
          },
        };
      }
      if (call.method === "POST" && call.url.endsWith("/api/session")) {
        return { status: 200, body: { data: { id: "ses_model" } } };
      }
      if (call.url.includes("/api/session/ses_model/model")) {
        return { status: 204, raw: "" };
      }
      if (call.url.includes("/api/session/ses_model/prompt")) {
        promptCount += 1;
        return {
          status: 200,
          body: {
            data: {
              id: `msg_u${promptCount}`,
              time: { created: promptCount * 1000 },
            },
          },
        };
      }
      if (call.url.includes("/api/session/ses_model/permission")) {
        return { status: 200, body: { data: [] } };
      }
      if (call.url.includes("/api/session/ses_model/message")) {
        return {
          status: 200,
          body: v2Messages(promptCount, "model answer"),
        };
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });

    const deps = { fetchFn, pollIntervalMs: 1 };
    const first = await runOpenCodeJob(
      {
        baseUrl: "http://127.0.0.1:4096",
        connectionId: "model-conn",
        provenance: "local",
        prompt: "one",
        model: "opencode/big-pickle",
        secret: "pw",
      },
      deps,
    );
    expect(first).toBe("model answer");
    const createCall = calls.find(
      (c) => c.method === "POST" && c.url.endsWith("/api/session"),
    );
    expect(JSON.parse(String(createCall?.body))).toEqual({
      title: "Crew shared agent",
      model: { providerID: "opencode", id: "big-pickle" },
    });

    const second = await runOpenCodeJob(
      {
        baseUrl: "http://127.0.0.1:4096",
        connectionId: "model-conn",
        provenance: "local",
        prompt: "two",
        model: "opencode/big-pickle",
        secret: "pw",
      },
      deps,
    );
    expect(second).toBe("model answer");
    const switchCall = calls.find((c) =>
      c.url.includes("/api/session/ses_model/model"),
    );
    expect(switchCall?.method).toBe("POST");
    expect(JSON.parse(String(switchCall?.body))).toEqual({
      model: { providerID: "opencode", id: "big-pickle" },
    });
  });

  it("returns an honest permission error without approving or hanging", async () => {
    const { fetchFn, calls } = makeFetch((call) => {
      if (call.url.endsWith("/api/info")) {
        return { status: 200, body: { version: "2.4.2" } };
      }
      if (call.method === "POST" && call.url.endsWith("/api/session")) {
        return { status: 200, body: { data: { id: "ses_perm" } } };
      }
      if (call.url.includes("/api/session/ses_perm/prompt")) {
        return {
          status: 200,
          body: { data: { id: "msg_u1", time: { created: 1000 } } },
        };
      }
      if (call.url.includes("/api/session/ses_perm/permission")) {
        return {
          status: 200,
          body: {
            data: [
              {
                id: "perm_1",
                sessionID: "ses_perm",
                action: "bash",
                resources: ["ls"],
              },
            ],
          },
        };
      }
      if (call.url.includes("/api/session/ses_perm/interrupt")) {
        return { status: 200, body: {} };
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });

    let caught: unknown;
    try {
      await runOpenCodeJob(
        {
          baseUrl: "http://127.0.0.1:4096",
          connectionId: "perm-conn",
          prompt: "run bash",
          secret: "pw",
        },
        { fetchFn, pollIntervalMs: 1 },
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toMatchObject({ code: "permission" });
    expect((caught as Error).message.toLowerCase()).toContain("permission");
    expect(calls.some((c) => c.url.includes("/reply"))).toBe(false);
    expect(
      calls.some(
        (c) => c.method === "POST" && c.url.includes("/interrupt"),
      ),
    ).toBe(true);
  });

  it("surfaces failed idle outcomes without leaking upstream error text", async () => {
    const { fetchFn } = makeFetch((call) => {
      if (call.url.endsWith("/api/info")) {
        return { status: 200, body: { version: "2.4.2" } };
      }
      if (call.method === "POST" && call.url.endsWith("/api/session")) {
        return { status: 200, body: { data: { id: "ses_fail" } } };
      }
      if (call.url.includes("/api/session/ses_fail/prompt")) {
        return {
          status: 200,
          body: { data: { id: "msg_u1", time: { created: 1000 } } },
        };
      }
      if (call.url.includes("/api/session/ses_fail/permission")) {
        return { status: 200, body: { data: [] } };
      }
      if (call.url.includes("/api/session/ses_fail/message")) {
        return {
          status: 200,
          body: {
            data: [
              {
                id: "msg_i1",
                type: "idle",
                outcome: "failed",
                error: {
                  type: "provider",
                  status: 500,
                  message: "upstream secret detail",
                },
                time: { created: 2000 },
              },
              {
                id: "msg_u1",
                type: "user",
                time: { created: 1000 },
              },
            ],
          },
        };
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });

    let caught: unknown;
    try {
      await runOpenCodeJob(
        {
          baseUrl: "http://127.0.0.1:4096",
          connectionId: "fail-conn",
          prompt: "hello",
          secret: "pw",
        },
        { fetchFn, pollIntervalMs: 1 },
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toMatchObject({ code: "http", status: 500 });
    expect((caught as Error).message).not.toContain("upstream secret detail");
  });

  it("maps 401 on /api/info to an auth error without echoing the server body", async () => {
    const { fetchFn } = makeFetch(() => ({
      status: 401,
      body: {
        _tag: "UnauthorizedError",
        message: "Authentication required for secret server",
      },
    }));
    let caught: unknown;
    try {
      await runOpenCodeJob(
        {
          baseUrl: "http://127.0.0.1:4096",
          connectionId: "auth-conn",
          prompt: "hello",
          secret: "wrong",
        },
        { fetchFn, pollIntervalMs: 1 },
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toMatchObject({ code: "auth", status: 401 });
    expect((caught as Error).message).not.toContain("Authentication required");
    expect((caught as Error).message.toLowerCase()).toContain("auth rejected");
  });

  it("times out cleanly when no idle message arrives", async () => {
    const { fetchFn, calls } = makeFetch((call) => {
      if (call.url.endsWith("/api/info")) {
        return { status: 200, body: { version: "2.4.2" } };
      }
      if (call.method === "POST" && call.url.endsWith("/api/session")) {
        return { status: 200, body: { data: { id: "ses_slow" } } };
      }
      if (call.url.includes("/api/session/ses_slow/prompt")) {
        return {
          status: 200,
          body: { data: { id: "msg_u1", time: { created: 1000 } } },
        };
      }
      if (call.url.includes("/api/session/ses_slow/permission")) {
        return { status: 200, body: { data: [] } };
      }
      if (call.url.includes("/api/session/ses_slow/message")) {
        return {
          status: 200,
          body: {
            data: [
              {
                id: "msg_u1",
                type: "user",
                time: { created: 1000 },
              },
            ],
          },
        };
      }
      if (call.url.includes("/api/session/ses_slow/interrupt")) {
        return { status: 200, body: {} };
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });

    await expect(
      runOpenCodeJob(
        {
          baseUrl: "http://127.0.0.1:4096",
          connectionId: "slow-conn",
          prompt: "hello",
          secret: "pw",
        },
        { fetchFn, pollIntervalMs: 5, timeoutMs: 40 },
      ),
    ).rejects.toMatchObject({ code: "timeout" });
    expect(calls.some((c) => c.url.includes("/api/session/ses_slow/prompt"))).toBe(
      true,
    );
  });
});

describe("runOpenCodeJob: v1 detection fallback", () => {
  it("falls back to /global/health + /session when /api/info is absent", async () => {
    const { fetchFn, calls } = makeFetch((call) => {
      if (call.url.endsWith("/api/info")) {
        return { status: 404, raw: "not found" };
      }
      if (call.url.endsWith("/global/health")) {
        return { status: 200, body: { healthy: true, version: "1.0.0" } };
      }
      if (call.method === "POST" && call.url.endsWith("/session")) {
        return { status: 200, body: { id: "ses_v1" } };
      }
      if (call.url.endsWith("/session/ses_v1/message")) {
        return {
          status: 200,
          body: {
            info: { role: "assistant" },
            parts: [{ type: "text", text: "v1 answer" }],
          },
        };
      }
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });

    const text = await runOpenCodeJob(
      {
        baseUrl: "http://127.0.0.1:4096",
        connectionId: "v1-conn",
        prompt: "hello v1",
        secret: "pw",
      },
      { fetchFn },
    );
    expect(text).toBe("v1 answer");
    expect(calls.some((c) => c.url.endsWith("/api/info"))).toBe(true);
    expect(calls.some((c) => c.url.endsWith("/global/health"))).toBe(true);
    expect(calls.some((c) => c.url.endsWith("/api/session"))).toBe(false);
    const promptCall = calls.find(
      (c) => c.method === "POST" && c.url.endsWith("/session/ses_v1/message"),
    );
    expect(JSON.parse(String(promptCall?.body))).toEqual({
      parts: [{ type: "text", text: "hello v1" }],
    });
    expect(promptCall?.headers.Authorization).toBe(basicAuth("pw"));
  });

  it("rejects servers that answer neither /api/info nor /global/health", async () => {
    const { fetchFn } = makeFetch((call) => {
      if (call.url.endsWith("/api/info")) {
        return { status: 404, raw: "not found" };
      }
      return {
        status: 200,
        raw: "<!doctype html><html><title>OpenCode</title></html>",
      };
    });
    await expect(
      runOpenCodeJob(
        {
          baseUrl: "http://127.0.0.1:4096",
          connectionId: "html-conn",
          prompt: "hello",
          secret: "pw",
        },
        { fetchFn },
      ),
    ).rejects.toMatchObject({ code: "bad-response" });
  });
});

describe("OpenCode session isolation between requesters", () => {
  const servers = {
    v2: (call: Call, created: () => string): MockResult => {
      if (call.url.endsWith("/api/info")) {
        return { status: 200, body: { version: "2.4.2" } };
      }
      if (call.url.endsWith("/api/session")) {
        return { status: 200, body: { data: { id: created() } } };
      }
      if (call.url.endsWith("/prompt")) {
        return {
          status: 200,
          body: { data: { id: "msg_u1", time: { created: 1000 } } },
        };
      }
      if (call.url.endsWith("/permission")) {
        return { status: 200, body: { data: [] } };
      }
      return { status: 200, body: v2Messages(1, "ok") };
    },
    v1: (call: Call, created: () => string): MockResult => {
      if (call.url.endsWith("/api/info")) return { status: 404, raw: "no" };
      if (call.url.endsWith("/global/health")) {
        return { status: 200, body: { healthy: true } };
      }
      if (call.url.endsWith("/session")) {
        return { status: 200, body: { id: created() } };
      }
      return {
        status: 200,
        body: { parts: [{ type: "text", text: "ok" }] },
      };
    },
  };

  it.each(["v2", "v1"] as const)(
    "gives every job that is not local its own session (%s)",
    async (version) => {
      let count = 0;
      const { fetchFn, calls } = makeFetch((call) =>
        servers[version](call, () => `ses_${(count += 1)}`),
      );
      for (const provenance of [
        "remote",
        "local",
        "remote",
        undefined,
        "local",
      ] as const) {
        await runAgentJobForConnection(
          {
            connection: {
              id: "shared-conn",
              name: "OpenCode",
              kind: "agent",
              url: "http://127.0.0.1:4096",
              templateId: "opencode",
            },
            prompt: "hi",
            provenance,
          },
          { fetchFn, pollIntervalMs: 1 },
        );
      }
      const prompted = calls
        .filter((c) => c.method === "POST")
        .map((c) => /session\/(ses_\d+)\/(?:prompt|message)$/.exec(c.url)?.[1])
        .filter(Boolean);
      expect(prompted).toEqual(["ses_1", "ses_2", "ses_3", "ses_4", "ses_2"]);
    },
  );
});
