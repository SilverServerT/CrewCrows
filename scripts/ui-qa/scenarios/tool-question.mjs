/**
 * An agent may use a tool of an "ask me first" server only after the owner's
 * yes. A local stand-in plays both the model and the tool server.
 */
import http from "node:http";
import { assert, seedState } from "../lib.mjs";

/** The model asks for the lamp twice, then answers with what the tool said. */
async function standIn() {
  const used = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    const json = (value) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(value));
    };
    const data = body ? JSON.parse(body) : {};
    if (req.url.startsWith("/mcp")) {
      if (data.id === undefined) return res.writeHead(202).end();
      const answer = (result) => json({ jsonrpc: "2.0", id: data.id, result });
      if (data.method === "tools/list") {
        return answer({ tools: [{ name: "lamp", description: "Switch the lamp", inputSchema: { type: "object" } }] });
      }
      if (data.method === "tools/call") {
        used.push(data.params);
        return answer({ content: [{ type: "text", text: "lamp is on" }] });
      }
      return answer({ protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "qa", version: "1" } });
    }
    const results = (data.messages ?? []).filter((m) => m.role === "tool");
    const message =
      results.length < 2
        ? {
            role: "assistant",
            content: null,
            tool_calls: [
              { id: `call-${results.length}`, type: "function", function: { name: "lamp", arguments: '{"room":"hall"}' } },
            ],
          }
        : {
            role: "assistant",
            content: results.every((m) => m.content.includes("lamp is on")) ? "QA lamp done" : "QA lamp refused",
          };
    json({ choices: [{ index: 0, message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }] });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    used,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

export default [
  {
    id: "tool-question",
    title: "An agent uses a tool of an ask-first server only after the owner's yes",
    async run(ctx) {
      const server = await standIn();
      const checks = [];
      const seed = (askBeforeTools) =>
        ctx.seed({
          ...seedState({ layout: "stack", lastChannel: "general" }),
          "crew.connections.v1": JSON.stringify([
            {
              id: "conn-qa-model",
              name: "Lampbot",
              agentName: "Lampbot",
              kind: "llm",
              url: `${server.url}/v1`,
              templateId: "lm-studio",
              model: "qa",
              enabled: true,
            },
            {
              id: "conn-qa-tools",
              name: "Home",
              kind: "mcp",
              url: `${server.url}/mcp`,
              templateId: "mcp-generic",
              enabled: true,
              ...(askBeforeTools ? { askBeforeTools } : {}),
            },
          ]),
        });
      const ask = async (text) => {
        await ctx.fill('.chat__form textarea[aria-label="Chat message"]', `@lampbot ${text}`);
        await ctx.waitFor(`document.querySelector(".chat__send")?.disabled === false`, 2000);
        await ctx.click(".chat__send");
      };
      const popup = () => ctx.evaluate(`document.querySelector(".confirm-popup")?.innerText ?? ""`);
      const answered = (text) =>
        ctx.waitFor(`[...document.querySelectorAll(".chat__msg")].some((m) => m.textContent.includes(${JSON.stringify(text)}))`, 8000);
      const choose = async (label) => {
        await ctx.wait(600);
        await ctx.clickByText(".confirm-popup button", label, { exact: true });
      };
      try {
        await seed(true);
        await ask("lamp please");
        const asked = await ctx.waitForSelector(".confirm-popup", 8000);
        const text = await popup();
        await ctx.artifact("tool-question-popup");
        checks.push(
          assert(
            asked && text.includes("Lampbot") && text.includes("Home") && text.includes("lamp") && text.includes("hall"),
            "The question names the agent, the server, the tool and what is sent",
            { text },
          ),
          assert(server.used.length === 0, "Nothing was used before the answer"),
        );
        await choose("Cancel");
        await ctx.waitForSelector(".confirm-popup", 5000);
        await choose("Cancel");
        checks.push(
          assert(await answered("QA lamp refused"), "After no the agent goes on without the tool"),
          assert(server.used.length === 0, "No means the server is never called", server.used),
        );

        await seed(true);
        await ask("lamp again");
        await ctx.waitForSelector(".confirm-popup", 8000);
        await choose("Allow for this answer");
        checks.push(
          assert(await answered("QA lamp done"), "One yes can cover the whole answer"),
          assert(server.used.length === 2, "Both calls went through", server.used),
        );

        await seed(false);
        await ask("lamp as before");
        checks.push(
          assert(
            (await answered("QA lamp done")) && server.used.length === 4 && !(await popup()),
            "A server without the setting works without a question",
            server.used,
          ),
        );
        return { checks };
      } finally {
        await server.close();
      }
    },
  },
];
