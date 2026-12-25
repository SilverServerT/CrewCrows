import http from "node:http";
import {
  assert,
  clickElement,
  fillInput,
  waitFor,
} from "../lib.mjs";
import { waitConnectedPair, pairFresh } from "./pairing.mjs";

/**
 * Model (Ollama API) and MCP server on this machine only. Records the prompt
 * and tool names of every model request.
 */
export async function startFakeAgentServer() {
  const requests = [];
  // While held, model answers wait, so a test can act during a run.
  let gate = null;
  let release = () => {};
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += String(d)));
    req.on("end", async () => {
      const body = raw ? JSON.parse(raw) : {};
      const reply = (value) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(value));
      };
      if (req.url === "/mcp") {
        if (body.id === undefined) return res.writeHead(202).end();
        const result =
          body.method === "tools/list"
            ? { tools: [{ name: "qa_mcp_tool", inputSchema: { type: "object" } }] }
            : { protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "qa" } };
        return reply({ jsonrpc: "2.0", id: body.id, result });
      }
      const users = (body.messages ?? []).filter((m) => m.role === "user");
      const prompt = String(users.at(-1)?.content ?? "");
      requests.push({
        prompt,
        tools: (body.tools ?? []).map((t) => t.function.name).sort(),
      });
      const token = prompt.match(/qa-[a-z]+/)?.[0] ?? "unknown";
      if (gate) await gate;
      reply({ message: { role: "assistant", content: `QA answer for ${token}` }, done: true });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    requests,
    hold: () => {
      gate = new Promise((resolve) => (release = resolve));
    },
    release: () => {
      release();
      gate = null;
    },
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

/** Send one chat line through the composer. */
export async function typeChat(cdp, text) {
  await fillInput(cdp, '.chat__form textarea[aria-label="Chat message"]', text);
  await waitFor(
    cdp,
    `Boolean(document.querySelector(".chat__send") && !document.querySelector(".chat__send").disabled)`,
    2000,
  );
  await clickElement(cdp, ".chat__send");
}

export const CHAT_ROWS = (needle) =>
  `[...document.querySelectorAll(".chat__msg")].filter((el) =>
    (el.textContent || "").includes(${JSON.stringify(needle)})).length`;

/**
 * Two fresh peers in General, Peer A sharing one agent ("Sharedbot") that
 * answers through the fake model server.
 */
export async function pairWithSharedAgent(ctx, fake) {
  await pairFresh(ctx, {
    extraSeedA: {
      "crew.connections.v1": JSON.stringify([
        {
          id: "conn-qa-shared",
          name: "Sharedbot",
          agentName: "Sharedbot",
          kind: "llm",
          url: `${fake.url}/`,
          templateId: "ollama",
          model: "qa",
          enabled: true,
          shared: true,
        },
      ]),
    },
  });
  await waitConnectedPair(ctx);
  const seen = await waitFor(
    ctx.cdpB,
    `[...document.querySelectorAll(".sidebar .member--agent")].some(
      (el) => (el.textContent || "").includes("Sharedbot"))`,
    20000,
  );
  ctx.check(assert(seen, "Peer B sees the shared agent of Peer A"));
}
