import test from "node:test";
import assert from "node:assert/strict";

import { WhisperHub } from "../src/hub.js";
import worker from "../src/index.js";
import {
  buildInitializeResult,
  buildToolCallResult,
  negotiateProtocolVersion,
} from "../src/mcp.js";

const ADMIN = "admin-secret-token";
const AGENT_TOKEN = "agent-token-0123456789";
const RECEIVER_TOKEN = "receiver-token-0123456789";

function makeState() {
  const data = new Map();
  return {
    data,
    storage: {
      async get(key) {
        return data.has(key) ? structuredClone(data.get(key)) : undefined;
      },
      async put(key, value) {
        data.set(key, structuredClone(value));
      },
      async delete(key) {
        return data.delete(key);
      },
      async list({ prefix = "" } = {}) {
        const keys = [...data.keys()].filter((key) => key.startsWith(prefix)).sort();
        return new Map(keys.map((key) => [key, structuredClone(data.get(key))]));
      },
    },
  };
}

function req(url, init = {}) {
  return new Request("https://example.test" + url, init);
}

function adminPost(payload) {
  return req("/admin/users", {
    method: "POST",
    headers: { "X-Admin-Token": ADMIN, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

function mcpPost(token, body) {
  return req("/mcp", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function makeHub() {
  const state = makeState();
  const hub = new WhisperHub(state, { ADMIN_TOKEN: ADMIN });
  const env = {
    WHISPER_HUB: {
      idFromName: (name) => name,
      get: () => hub,
    },
  };
  await hub.fetch(
    adminPost({ crewId: "room", ownerName: "Alice", token: RECEIVER_TOKEN }),
  );
  await hub.fetch(
    adminPost({
      crewId: "room",
      ownerName: "HA Agent",
      targetOwner: "Alice",
      token: AGENT_TOKEN,
      permissions: ["send", "public"],
    }),
  );
  return { hub, env, state };
}

test("mcp protocol helper: version negotiation and tool result text", () => {
  assert.equal(negotiateProtocolVersion("2025-03-26"), "2025-03-26");
  assert.equal(negotiateProtocolVersion("2025-06-18"), "2025-06-18");
  assert.equal(negotiateProtocolVersion("2099-01-01"), "2099-01-01");
  assert.equal(negotiateProtocolVersion(42), "2025-06-18");
  assert.equal(negotiateProtocolVersion("nope"), "2025-06-18");

  const init = buildInitializeResult({ protocolVersion: "2025-03-26" });
  assert.equal(init.protocolVersion, "2025-03-26");
  assert.equal(init.serverInfo.name, "crew-whisper");
  assert.deepEqual(init.capabilities, { tools: { listChanged: false } });

  assert.match(
    buildToolCallResult({ ok: true, queued: false, ownerName: "Alice" }).content[0].text,
    /sent to Alice/,
  );
  assert.match(
    buildToolCallResult({ ok: true, queued: true, ownerName: "Alice" }).content[0].text,
    /queued for Alice/,
  );
  assert.equal(
    buildToolCallResult({ ok: false, error: "invalid_text" }).isError,
    true,
  );
});

test("worker /mcp forwards POST and rejects GET/OPTIONS", async () => {
  const { hub, env } = await makeHub();

  const ok = await worker.fetch(
    mcpPost(AGENT_TOKEN, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {} },
    }),
    env,
  );
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.equal(data.jsonrpc, "2.0");
  assert.equal(data.id, 1);
  assert.equal(data.result.serverInfo.name, "crew-whisper");

  const getRes = await worker.fetch(req("/mcp", { method: "GET" }), env);
  assert.equal(getRes.status, 405);
  const options = await worker.fetch(req("/mcp", { method: "OPTIONS" }), env);
  assert.equal(options.status, 405);
  assert.ok(hub);
});

test("mcp requires a send token", async () => {
  const { hub } = await makeHub();
  const body = { jsonrpc: "2.0", id: 1, method: "initialize", params: {} };

  const missing = await hub.fetch(mcpPost("", body));
  assert.equal(missing.status, 401);
  assert.deepEqual(await missing.json(), { ok: false, error: "unauthorized" });

  const bad = await hub.fetch(mcpPost("nope", body));
  assert.equal(bad.status, 401);

  const noSend = await hub.fetch(mcpPost(RECEIVER_TOKEN, body));
  assert.equal(noSend.status, 403);
  assert.deepEqual(await noSend.json(), { ok: false, error: "forbidden" });
});

test("mcp initialize, initialized notification, ping, tools/list", async () => {
  const { hub } = await makeHub();

  const init = await hub.fetch(
    mcpPost(AGENT_TOKEN, {
      jsonrpc: "2.0",
      id: 7,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    }),
  );
  assert.equal(init.status, 200);
  const initJson = await init.json();
  assert.equal(initJson.id, 7);
  assert.equal(initJson.result.protocolVersion, "2025-03-26");
  assert.equal(initJson.result.serverInfo.name, "crew-whisper");
  assert.equal(initJson.result.capabilities.tools.listChanged, false);

  const note = await hub.fetch(
    mcpPost(AGENT_TOKEN, {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }),
  );
  assert.equal(note.status, 202);

  const ping = await hub.fetch(
    mcpPost(AGENT_TOKEN, { jsonrpc: "2.0", id: 8, method: "ping" }),
  );
  assert.deepEqual(await ping.json(), { jsonrpc: "2.0", id: 8, result: {} });

  const list = await hub.fetch(
    mcpPost(AGENT_TOKEN, { jsonrpc: "2.0", id: 9, method: "tools/list", params: {} }),
  );
  const listJson = await list.json();
  assert.equal(listJson.result.tools.length, 2);
  const tool = listJson.result.tools.find((t) => t.name === "whisper");
  const imageTool = listJson.result.tools.find((t) => t.name === "send_image");
  assert.ok(tool);
  assert.ok(imageTool);
  assert.equal(tool.inputSchema.required[0], "text");
  assert.equal(tool.inputSchema.properties.public.type, "boolean");
  assert.equal(imageTool.inputSchema.required[0], "image");
  assert.equal(imageTool.inputSchema.properties.prompt.type, "string");
  assert.equal(imageTool.inputSchema.properties.model.type, "string");
});

test("mcp tools/call queues whisper for targetOwner and allows public", async () => {
  const { hub } = await makeHub();

  const call = await hub.fetch(
    mcpPost(AGENT_TOKEN, {
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: {
        name: "whisper",
        arguments: {
          text: "Build finished.",
          public: true,
          channelId: "general",
          sender: "home-assistant",
        },
      },
    }),
  );
  assert.equal(call.status, 200);
  const callJson = await call.json();
  assert.equal(callJson.id, 10);
  assert.equal(callJson.result.isError, false);
  assert.match(callJson.result.content[0].text, /queued for Alice/);

  const pending = await hub.readPending();
  const jobs = Object.values(pending);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].ownerKey, "room\0Alice");
  assert.equal(jobs[0].job.text, "Build finished.");
  assert.equal(jobs[0].job.public, true);
  assert.equal(jobs[0].job.channelId, "general");
  assert.equal(jobs[0].job.sender, "home-assistant");
});

test("mcp tools/call returns tool errors for bad input and unknown tools/methods", async () => {
  const { hub } = await makeHub();

  const empty = await hub.fetch(
    mcpPost(AGENT_TOKEN, {
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "whisper", arguments: { text: "" } },
    }),
  );
  const emptyJson = await empty.json();
  assert.equal(emptyJson.result.isError, true);
  assert.match(emptyJson.result.content[0].text, /invalid_text/);

  const unknownTool = await hub.fetch(
    mcpPost(AGENT_TOKEN, {
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: { name: "nope", arguments: {} },
    }),
  );
  const unknownToolJson = await unknownTool.json();
  assert.equal(unknownToolJson.error.code, -32602);

  const unknownMethod = await hub.fetch(
    mcpPost(AGENT_TOKEN, { jsonrpc: "2.0", id: 13, method: "nope" }),
  );
  const unknownMethodJson = await unknownMethod.json();
  assert.equal(unknownMethodJson.error.code, -32601);

  const badJson = await hub.fetch(mcpPost(AGENT_TOKEN, "not json"));
  assert.equal(badJson.status, 400);
});
