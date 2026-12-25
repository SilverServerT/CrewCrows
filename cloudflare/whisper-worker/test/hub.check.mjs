import test from "node:test";
import assert from "node:assert/strict";

import {
  MAX_BODY_BYTES,
  MAX_IMAGE_DATAURL_LENGTH,
  PENDING_LIMIT,
  PENDING_TTL_MS,
} from "../src/core.js";
import { WhisperHub } from "../src/hub.js";
import worker from "../src/index.js";

const ADMIN = "admin-secret-token";
const ALICE_TOKEN = "alice-token-0123456789";
const AGENT_TOKEN = "agent-token-0123456789";

// SQLite-backed Durable Objects: key and value combined cannot exceed 8 MB.
// https://developers.cloudflare.com/durable-objects/platform/limits/
const MAX_STORED_BYTES = 8_000_000;

function makeState() {
  const data = new Map();
  return {
    data,
    storage: {
      async get(key) {
        return data.has(key) ? structuredClone(data.get(key)) : undefined;
      },
      async put(key, value) {
        if (key.length + JSON.stringify(value).length > MAX_STORED_BYTES) {
          throw new Error("string or blob too big: SQLITE_TOOBIG");
        }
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

class FakeSocket {
  constructor() {
    this.readyState = 0;
    this.sent = [];
    this.listeners = new Map();
    this.closed = null;
  }
  accept() {
    this.readyState = 1;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  emit(type, event = {}) {
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
  send(data) {
    if (this.readyState !== 1) throw new Error("not open");
    this.sent.push(JSON.parse(data));
  }
  close(code, reason = "") {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.closed = { code, reason };
    this.emit("close", {});
    this.emit("error", {});
  }
  receive(obj) {
    this.emit("message", { data: typeof obj === "string" ? obj : JSON.stringify(obj) });
  }
}

let lastPair = null;
class FakeWebSocketPair {
  constructor() {
    const client = new FakeSocket();
    const server = new FakeSocket();
    this[0] = client;
    this[1] = server;
    lastPair = [client, server];
  }
}

function installGlobals() {
  const originalWebSocketPair = globalThis.WebSocketPair;
  const originalResponse = globalThis.Response;
  globalThis.WebSocketPair = FakeWebSocketPair;
  globalThis.Response = class extends originalResponse {
    constructor(body, init) {
      if (init && init.status === 101) {
        super(null, { status: 200 });
        this.webSocket = init.webSocket;
      } else {
        super(body, init);
      }
    }
  };
  return () => {
    globalThis.WebSocketPair = originalWebSocketPair;
    globalThis.Response = originalResponse;
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// The hub hashes tokens on another thread, which can take longer than a few
// timer ticks when the computer is busy. So wait for the hashes themselves.
const hashing = new Set();
const digest = crypto.subtle.digest.bind(crypto.subtle);
crypto.subtle.digest = (...args) => {
  const result = digest(...args);
  hashing.add(result);
  const done = () => hashing.delete(result);
  result.then(done, done);
  return result;
};
const settle = async () => {
  await tick();
  while (hashing.size > 0) {
    await Promise.allSettled(hashing);
    await tick();
  }
  await tick();
};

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

function whisperPost(token, body) {
  return req("/whisper", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("worker /health, method rejection, and DO forwarding", async () => {
  const state = makeState();
  const hub = new WhisperHub(state, { ADMIN_TOKEN: ADMIN });
  const env = {
    WHISPER_HUB: {
      idFromName: (name) => name,
      get: () => hub,
    },
  };

  const health = await worker.fetch(req("/health"), env);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true, service: "crew-whisper-cloud" });

  const options = await worker.fetch(req("/whisper", { method: "OPTIONS" }), env);
  assert.equal(options.status, 405);
  assert.deepEqual(await options.json(), { ok: false, error: "method_not_allowed" });

  const notFound = await worker.fetch(req("/nope"), env);
  assert.equal(notFound.status, 404);
  assert.deepEqual(await notFound.json(), { ok: false, error: "not_found" });

  const forwarded = await worker.fetch(
    req("/admin/users", { headers: { "X-Admin-Token": "bad" } }),
    env,
  );
  assert.equal(forwarded.status, 401);
});

test("admin user CRUD, token rotation, and no token echo/leak", async () => {
  const state = makeState();
  const hub = new WhisperHub(state, { ADMIN_TOKEN: ADMIN });

  // Missing ADMIN_TOKEN -> 503
  const unconfigured = new WhisperHub(makeState(), {});
  const res503 = await unconfigured.fetch(adminPost({}));
  assert.equal(res503.status, 503);
  assert.deepEqual(await res503.json(), { ok: false, error: "admin_not_configured" });

  // Register Alice with default receive permission
  const created = await hub.fetch(
    adminPost({ crewId: "room", ownerName: "Alice", token: ALICE_TOKEN }),
  );
  assert.equal(created.status, 200);
  const createdText = await created.text();
  assert.equal(createdText.includes(ALICE_TOKEN), false);
  assert.deepEqual(JSON.parse(createdText), {
    ok: true,
    ownerName: "Alice",
    crewId: "room",
    permissions: ["receive"],
  });

  // Register agent token (send + public)
  const agentRes = await hub.fetch(
    adminPost({
      crewId: "room",
      ownerName: "Agent",
      token: AGENT_TOKEN,
      permissions: ["send", "public"],
    }),
  );
  assert.equal(agentRes.status, 200);

  // Listing never includes tokens or hashes
  const listRes = await hub.fetch(
    req("/admin/users?crewId=room", { headers: { "X-Admin-Token": ADMIN } }),
  );
  assert.equal(listRes.status, 200);
  const listText = await listRes.text();
  assert.equal(listText.includes(ALICE_TOKEN), false);
  assert.equal(listText.includes(AGENT_TOKEN), false);
  const list = JSON.parse(listText);
  assert.equal(list.ok, true);
  assert.equal(list.users.length, 2);
  assert.deepEqual(
    list.users.map((u) => ({ ownerName: u.ownerName, crewId: u.crewId, permissions: u.permissions })),
    [
      { ownerName: "Agent", crewId: "room", permissions: ["send", "public"] },
      { ownerName: "Alice", crewId: "room", permissions: ["receive"] },
    ],
  );
  assert.equal(Object.keys(list.users[0]).sort().join(","), "crewId,ownerName,permissions");

  // Filter by other crew returns empty
  const otherListRes = await hub.fetch(
    req("/admin/users?crewId=other", { headers: { "X-Admin-Token": ADMIN } }),
  );
  assert.deepEqual((await otherListRes.json()).users, []);

  // Rotate Alice's token: old key removed, new key stored
  const rotatedToken = "alice-token-rotated-0001";
  const rotateRes = await hub.fetch(
    adminPost({ crewId: "room", ownerName: "Alice", token: rotatedToken }),
  );
  assert.equal(rotateRes.status, 200);
  const storedUsers = await state.storage.get("users");
  const storedIndex = await state.storage.get("ownerIndex");
  assert.equal(Object.keys(storedUsers).length, 2);
  assert.equal(storedIndex["room\0Alice"] !== undefined, true);
  const oldUsers = await hub.fetch(
    req("/admin/users?crewId=room", { headers: { "X-Admin-Token": ADMIN } }),
  );
  assert.equal((await oldUsers.json()).users.length, 2);
  // Old token no longer authenticates
  const oldWhisper = await hub.fetch(
    whisperPost(ALICE_TOKEN, { text: "hi" }),
  );
  assert.equal(oldWhisper.status, 401);

  // DELETE Alice removes user and returns 404 on repeat
  const delRes = await hub.fetch(
    req("/admin/users?crewId=room&ownerName=Alice", {
      method: "DELETE",
      headers: { "X-Admin-Token": ADMIN },
    }),
  );
  assert.equal(delRes.status, 200);
  assert.deepEqual(await delRes.json(), { ok: true, ownerName: "Alice", crewId: "room" });

  const delAgain = await hub.fetch(
    req("/admin/users?crewId=room&ownerName=Alice", {
      method: "DELETE",
      headers: { "X-Admin-Token": ADMIN },
    }),
  );
  assert.equal(delAgain.status, 404);

  const missingQuery = await hub.fetch(
    req("/admin/users?crewId=room", { method: "DELETE", headers: { "X-Admin-Token": ADMIN } }),
  );
  assert.equal(missingQuery.status, 400);
});

test("POST /whisper auth, permissions, body limits, queueing, and 429", async () => {
  const state = makeState();
  const hub = new WhisperHub(state, { ADMIN_TOKEN: ADMIN });

  await hub.fetch(adminPost({ crewId: "room", ownerName: "Alice", token: ALICE_TOKEN }));
  await hub.fetch(
    adminPost({
      crewId: "room",
      ownerName: "Agent",
      token: AGENT_TOKEN,
      permissions: ["send", "public"],
    }),
  );

  // Missing / bad token -> 401
  assert.equal(
    (await hub.fetch(req("/whisper", { method: "POST", body: "{}" }))).status,
    401,
  );
  assert.equal((await hub.fetch(whisperPost("wrong-token-0000000000", { text: "hi" }))).status, 401);

  // Alice has no send permission -> 403
  assert.equal((await hub.fetch(whisperPost(ALICE_TOKEN, { text: "hi" }))).status, 403);

  // Agent token via X-Whisper-Token header works; queued=true with no socket
  const viaHeader = await hub.fetch(
    req("/whisper", {
      method: "POST",
      headers: { "X-Whisper-Token": AGENT_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "  hello crew  ", sender: "Agent", public: true }),
    }),
  );
  assert.equal(viaHeader.status, 200);
  const queued = await viaHeader.json();
  assert.equal(queued.ok, true);
  assert.match(queued.id, /^w-/);
  assert.equal(queued.queued, true);

  // Public denied for receive-only record
  const receiveSending = await hub.fetch(
    adminPost({
      crewId: "room",
      ownerName: "Sender",
      token: "sender-token-0123456789",
      permissions: ["send"],
    }),
  );
  assert.equal(receiveSending.status, 200);
  assert.equal(
    (await hub.fetch(
      whisperPost("sender-token-0123456789", { text: "hi", public: true }),
    )).status,
    403,
  );

  // Body too large -> 413
  const huge = JSON.stringify({ text: "a".repeat(MAX_BODY_BYTES) });
  assert.equal(new TextEncoder().encode(huge).length > MAX_BODY_BYTES, true);
  const tooBig = await hub.fetch(whisperPost(AGENT_TOKEN, huge));
  assert.equal(tooBig.status, 413);
  assert.deepEqual(await tooBig.json(), { ok: false, error: "payload_too_large" });

  // Invalid JSON / invalid fields -> 400
  assert.equal((await hub.fetch(whisperPost(AGENT_TOKEN, "{nope"))).status, 400);
  assert.equal((await hub.fetch(whisperPost(AGENT_TOKEN, { text: "" }))).status, 400);

  // Wrong target -> 403
  assert.equal((await hub.fetch(whisperPost(AGENT_TOKEN, { text: "hi", to: "Alice" }))).status, 403);
  assert.equal((await hub.fetch(whisperPost(AGENT_TOKEN, { text: "hi", to: "Agent" }))).status, 200);

  // Queue cap: already 2 pending for Agent (ownerName Agent) — fill to 20 then 429
  const pendingNow = await hub.readPending();
  let count = Object.values(pendingNow).filter((e) => e.ownerKey === "room\0Agent").length;
  while (count < PENDING_LIMIT) {
    const r = await hub.fetch(whisperPost(AGENT_TOKEN, { text: `msg ${count}` }));
    assert.equal(r.status, 200);
    count += 1;
  }
  const full = await hub.fetch(whisperPost(AGENT_TOKEN, { text: "overflow" }));
  assert.equal(full.status, 429);
  assert.deepEqual(await full.json(), { ok: false, error: "queue_full" });
});

test("GET /crew hello, ready, pending replay, ack, replacement, unauthorized, delete close", async () => {
  const restore = installGlobals();
  try {
    const state = makeState();
    const hub = new WhisperHub(state, { ADMIN_TOKEN: ADMIN });
    await hub.fetch(adminPost({ crewId: "room", ownerName: "Alice", token: ALICE_TOKEN }));
    await hub.fetch(
      adminPost({
        crewId: "room",
        ownerName: "Agent",
        token: AGENT_TOKEN,
        permissions: ["send", "public"],
      }),
    );

    // Register Bob with send+receive so the same token can queue and consume whispers.
    const BOB_TOKEN = "bob-token-01234567890";
    await hub.fetch(
      adminPost({
        crewId: "room",
        ownerName: "Bob",
        token: BOB_TOKEN,
        permissions: ["send", "receive", "public"],
      }),
    );
    const bobKey = "room\0Bob";

    // Whispers queued for Bob while offline
    const w1 = await (await hub.fetch(whisperPost(BOB_TOKEN, { text: "first", to: "Bob" }))).json();
    // Same-millisecond whispers are ordered by their random id: wait for a later one.
    const sentAt = Date.now();
    while (Date.now() <= sentAt) await tick();
    const w2 = await (await hub.fetch(whisperPost(BOB_TOKEN, { text: "second" }))).json();
    assert.equal(w1.queued, true);
    assert.equal(w2.queued, true);

    // Non-upgrade GET /crew -> 400
    const noUpgrade = await hub.fetch(req("/crew"));
    assert.equal(noUpgrade.status, 400);
    assert.deepEqual(await noUpgrade.json(), { ok: false, error: "upgrade_required" });

    const upgradeReq = () =>
      req("/crew", { headers: { Upgrade: "websocket" } });

    // Invalid hello -> error unauthorized + close 4401
    const badResp = await hub.fetch(upgradeReq());
    const badServer = lastPair[1];
    assert.equal(badResp.webSocket, lastPair[0]);
    badServer.receive({ type: "hello", token: "wrong-token-0000000000", crewId: "room" });
    await settle();
    assert.deepEqual(badServer.sent[0], { type: "error", error: "unauthorized" });
    assert.equal(badServer.closed.code, 4401);

    // Wrong crew -> 4401
    const wrongCrewResp = await hub.fetch(upgradeReq());
    const wrongCrewServer = lastPair[1];
    assert.equal(wrongCrewResp.status, 200);
    wrongCrewServer.receive({ type: "hello", token: BOB_TOKEN, crewId: "other" });
    await settle();
    assert.equal(wrongCrewServer.closed.code, 4401);

    // Send permission but no receive permission -> 4401 (Alice rotated register had receive; test sender-only)
    const SENDER_ONLY = "sender-only-token-0001";
    await hub.fetch(
      adminPost({
        crewId: "room",
        ownerName: "Sender",
        token: SENDER_ONLY,
        permissions: ["send"],
      }),
    );
    await hub.fetch(upgradeReq());
    const senderServer = lastPair[1];
    senderServer.receive({ type: "hello", token: SENDER_ONLY, crewId: "room" });
    await settle();
    assert.deepEqual(senderServer.sent[0], { type: "error", error: "unauthorized" });
    assert.equal(senderServer.closed.code, 4401);

    // Valid hello -> ready + pending in ts order
    const resp = await hub.fetch(upgradeReq());
    const server = lastPair[1];
    assert.equal(resp.webSocket, lastPair[0]);
    server.receive({ type: "hello", token: BOB_TOKEN, crewId: "room" });
    await settle();
    assert.deepEqual(server.sent[0], { type: "ready", ownerName: "Bob", crewId: "room" });
    const delivered = server.sent.slice(1).map((m) => m.type);
    assert.deepEqual(delivered, ["whisper", "whisper"]);
    const deliveredIds = server.sent.slice(1).map((m) => m.job.id);
    assert.deepEqual(deliveredIds, [w1.id, w2.id]);
    assert.equal(server.sent[1].job.text, "first");
    assert.equal(server.sent[2].job.text, "second");

    // Pending still present until ack
    let pending = await hub.readPending();
    assert.equal(pending[w1.id].ownerKey, bobKey);

    // Ack removes only that job
    server.receive({ type: "ack", id: w1.id });
    await settle();
    pending = await hub.readPending();
    assert.equal(w1.id in pending, false);
    assert.equal(w2.id in pending, true);

    // Ping -> pong
    server.receive({ type: "ping" });
    await settle();
    assert.deepEqual(server.sent.at(-1), { type: "pong" });

    // While connected, whisper is delivered immediately and queued=false
    const liveRes = await hub.fetch(whisperPost(BOB_TOKEN, { text: "live" }));
    const live = await liveRes.json();
    assert.equal(live.queued, false);
    await settle();
    assert.deepEqual(server.sent.at(-1), {
      type: "whisper",
      job: { id: live.id, text: "live", public: false, ts: server.sent.at(-1).job.ts },
    });

    // Replacement closes previous socket with 4001
    await hub.fetch(upgradeReq());
    const server2 = lastPair[1];
    server2.receive({ type: "hello", token: BOB_TOKEN, crewId: "room" });
    await settle();
    assert.equal(server.closed.code, 4001);
    assert.deepEqual(server2.sent[0], { type: "ready", ownerName: "Bob", crewId: "room" });

    // Old socket close must not remove current connection: live send still unqueued
    const live2Res = await hub.fetch(whisperPost(BOB_TOKEN, { text: "live2" }));
    assert.equal((await live2Res.json()).queued, false);

    // DELETE closes socket with 4003 and removes pending for owner
    const delRes = await hub.fetch(
      req("/admin/users?crewId=room&ownerName=Bob", {
        method: "DELETE",
        headers: { "X-Admin-Token": ADMIN },
      }),
    );
    assert.equal(delRes.status, 200);
    assert.equal(server2.closed.code, 4003);
    pending = await hub.readPending();
    assert.equal(
      Object.values(pending).some((entry) => entry.ownerKey === bobKey),
      false,
    );

    // Token now unauthorized
    const afterDelete = await hub.fetch(whisperPost(BOB_TOKEN, { text: "gone" }));
    assert.equal(afterDelete.status, 401);
  } finally {
    restore();
  }
});

test("admin token rotation closes and removes a live /crew socket", async () => {
  const restore = installGlobals();
  try {
    const state = makeState();
    const hub = new WhisperHub(state, { ADMIN_TOKEN: ADMIN });
    const OLD_TOKEN = "rotate-old-token-0123";
    const NEW_TOKEN = "rotate-new-token-4567";
    const bobKey = "room\0Bob";
    await hub.fetch(
      adminPost({
        crewId: "room",
        ownerName: "Bob",
        token: OLD_TOKEN,
        permissions: ["send", "receive", "public"],
      }),
    );

    const upgradeReq = () =>
      req("/crew", { headers: { Upgrade: "websocket" } });
    await hub.fetch(upgradeReq());
    const server = lastPair[1];
    server.receive({ type: "hello", token: OLD_TOKEN, crewId: "room" });
    await settle();
    assert.deepEqual(server.sent[0], { type: "ready", ownerName: "Bob", crewId: "room" });
    assert.equal(hub.connections.has(bobKey), true);

    // Live delivery works before rotation.
    const before = await (await hub.fetch(whisperPost(OLD_TOKEN, { text: "before" }))).json();
    assert.equal(before.queued, false);
    server.receive({ type: "ack", id: before.id });
    await settle();
    const sentBefore = server.sent.length;

    // Rotate the token: the old socket must close immediately and be removed.
    const rotateRes = await hub.fetch(
      adminPost({
        crewId: "room",
        ownerName: "Bob",
        token: NEW_TOKEN,
        permissions: ["send", "receive", "public"],
      }),
    );
    assert.equal(rotateRes.status, 200);
    assert.equal(server.closed.code, 4003);
    assert.equal(server.closed.reason, "updated");
    assert.equal(hub.connections.has(bobKey), false);

    // New whispers are queued (not delivered to the closed old socket) and
    // replay when the new token reconnects.
    const after = await (await hub.fetch(whisperPost(NEW_TOKEN, { text: "after" }))).json();
    assert.equal(after.queued, true);
    await settle();
    assert.equal(server.sent.length, sentBefore);

    await hub.fetch(upgradeReq());
    const reconnected = lastPair[1];
    reconnected.receive({ type: "hello", token: NEW_TOKEN, crewId: "room" });
    await settle();
    assert.deepEqual(reconnected.sent[0], { type: "ready", ownerName: "Bob", crewId: "room" });
    const replayed = reconnected.sent.slice(1).map((m) => m.job.id);
    assert.deepEqual(replayed, [after.id]);
  } finally {
    restore();
  }
});

test("giving a token to someone else closes the previous owner's socket", async () => {
  const restore = installGlobals();
  try {
    const hub = new WhisperHub(makeState(), { ADMIN_TOKEN: ADMIN });
    const token = "shared-token-0123456";
    const give = (ownerName) =>
      hub.fetch(adminPost({ crewId: "room", ownerName, token }));
    await give("Alice");
    await hub.fetch(req("/crew", { headers: { Upgrade: "websocket" } }));
    const server = lastPair[1];
    server.receive({ type: "hello", token, crewId: "room" });
    await settle();
    assert.equal(hub.connections.has("room\0Alice"), true);

    await give("Alice");
    assert.equal(server.closed.code, 4003);
    await hub.fetch(req("/crew", { headers: { Upgrade: "websocket" } }));
    const again = lastPair[1];
    again.receive({ type: "hello", token, crewId: "room" });
    await settle();

    await give("Bob");
    assert.equal(again.closed?.code, 4003);
    assert.equal(hub.connections.has("room\0Alice"), false);
  } finally {
    restore();
  }
});

test("POST /whisper and MCP send_image carry bounded agent images", async () => {
  const state = makeState();
  const hub = new WhisperHub(state, { ADMIN_TOKEN: ADMIN });
  await hub.fetch(adminPost({ crewId: "room", ownerName: "Alice", token: ALICE_TOKEN }));
  await hub.fetch(
    adminPost({
      crewId: "room",
      ownerName: "Agent",
      token: AGENT_TOKEN,
      permissions: ["send", "public"],
    }),
  );
  const mcpPost = (token, body) =>
    req("/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify(body),
    });
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const res = await hub.fetch(
    whisperPost(AGENT_TOKEN, {
      image: png,
      imageName: "generated.png",
      prompt: `  ${"p".repeat(700)}  `,
      model: " flux ",
      text: "caption",
      sender: "Agent",
    }),
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  let pending = await hub.readPending();
  const job = pending[json.id]?.job;
  assert.equal(job.image, png);
  assert.equal(job.imageName, "generated.png");
  assert.equal(job.text, "caption");
  assert.equal(job.prompt, "p".repeat(600));
  assert.equal(job.model, "flux");

  const bad = await hub.fetch(
    whisperPost(AGENT_TOKEN, { image: "data:text/html;base64,AAAA" }),
  );
  assert.equal(bad.status, 400);

  const call = await hub.fetch(
    mcpPost(AGENT_TOKEN, {
      jsonrpc: "2.0",
      id: 21,
      method: "tools/call",
      params: {
        name: "send_image",
        arguments: {
          image: png,
          caption: "from MCP",
          name: "mcp.png",
          prompt: "a crow",
          model: "gemini",
          sender: "Agent",
        },
      },
    }),
  );
  assert.equal(call.status, 200);
  const callJson = await call.json();
  assert.equal(callJson.result.isError, false);
  assert.match(callJson.result.content[0].text, /Image/);
  pending = await hub.readPending();
  const imageJobs = Object.values(pending).filter((e) => e.job.image);
  assert.equal(imageJobs.length, 2);
  const fromMcp = imageJobs.find((e) => e.job.text === "from MCP").job;
  assert.equal(fromMcp.prompt, "a crow");
  assert.equal(fromMcp.model, "gemini");
});

const DUO_TOKEN = "duo-token-01234567890";

async function makeDuoHub(state = makeState()) {
  const hub = new WhisperHub(state, { ADMIN_TOKEN: ADMIN });
  for (const [ownerName, token] of [["Duo", DUO_TOKEN], ["Agent", AGENT_TOKEN]]) {
    await hub.fetch(
      adminPost({ crewId: "room", ownerName, token, permissions: ["send", "receive", "public"] }),
    );
  }
  return { hub, state };
}

async function connectDuo(hub) {
  await hub.fetch(req("/crew", { headers: { Upgrade: "websocket" } }));
  const server = lastPair[1];
  server.receive({ type: "hello", token: DUO_TOKEN, crewId: "room" });
  await settle();
  assert.equal(server.sent[0].type, "ready");
  return server;
}

const replayedIds = (server) => server.sent.slice(1).map((m) => m.job.id);

test("removing a sender also removes its waiting whispers, and only those", async () => {
  const state = makeState();
  const hub = new WhisperHub(state, { ADMIN_TOKEN: ADMIN });
  const bots = { "Bot A": "bot-a-token-0123456789", "Bot B": "bot-b-token-0123456789" };
  for (const [ownerName, token] of Object.entries(bots)) {
    const added = await hub.fetch(
      adminPost({ crewId: "room", ownerName, targetOwner: "Alice", token, permissions: ["send"] }),
    );
    assert.equal(added.status, 200);
    assert.equal((await hub.fetch(whisperPost(token, { text: ownerName }))).status, 200);
  }
  const removed = await hub.fetch(
    req("/admin/users?crewId=room&ownerName=Bot%20A", {
      method: "DELETE",
      headers: { "X-Admin-Token": ADMIN },
    }),
  );
  assert.equal(removed.status, 200);
  const waiting = Object.values(await hub.readPending()).map((entry) => entry.job.text);
  assert.deepEqual(waiting, ["Bot B"]);
});

test("reconnect does not replay whispers older than the pending lifetime", async (t) => {
  const restore = installGlobals();
  try {
    const { hub } = await makeDuoHub();
    const start = Date.now();
    let now = start;
    t.mock.method(Date, "now", () => now);
    await hub.fetch(whisperPost(DUO_TOKEN, { text: "stale" }));
    now = start + 1000;
    const fresh = await (await hub.fetch(whisperPost(DUO_TOKEN, { text: "fresh" }))).json();

    now = start + PENDING_TTL_MS + 1;
    assert.deepEqual(replayedIds(await connectDuo(hub)), [fresh.id]);
    assert.deepEqual(Object.keys(await hub.readPending()), [fresh.id]);
  } finally {
    restore();
  }
});

test("full image queues stay within the per-value storage limit", async () => {
  const { hub } = await makeDuoHub();
  const prefix = "data:image/png;base64,";
  const image = prefix + "A".repeat(MAX_IMAGE_DATAURL_LENGTH - prefix.length);
  for (const token of [AGENT_TOKEN, DUO_TOKEN]) {
    for (let i = 0; i < PENDING_LIMIT; i += 1) {
      assert.equal((await hub.fetch(whisperPost(token, { image }))).status, 200);
    }
  }
  assert.equal((await hub.fetch(whisperPost(DUO_TOKEN, { text: "x" }))).status, 429);
});

test("pending jobs stored by the previous version are kept, replayed and ackable", async () => {
  const restore = installGlobals();
  try {
    const { hub, state } = await makeDuoHub();
    const entry = (id, ts, ownerKey = "room\0Duo") => ({
      job: { id, text: id, public: false, ts },
      ownerKey,
    });
    const now = Date.now();
    await state.storage.put("pending", {
      "w-old": entry("w-old", now - PENDING_TTL_MS - 60_000),
      "w-b": entry("w-b", now - 1000),
      "w-a": entry("w-a", now - 500),
      "w-other": entry("w-other", now, "room\0Agent"),
    });

    const server = await connectDuo(hub);
    assert.deepEqual(replayedIds(server), ["w-b", "w-a"]);
    assert.equal(state.data.has("pending"), false);

    server.receive({ type: "ack", id: "w-b" });
    server.receive({ type: "ack", id: "w-other" });
    await settle();
    assert.deepEqual(Object.keys(await hub.readPending()).sort(), ["w-a", "w-other"]);
  } finally {
    restore();
  }
});

test("a failed queue write returns a clear error and later sends still work", async (t) => {
  const { hub, state } = await makeDuoHub();
  const put = t.mock.method(state.storage, "put", async () => {
    throw new Error("database or disk is full: SQLITE_FULL");
  });
  const failed = await hub.fetch(whisperPost(DUO_TOKEN, { text: "lost" }));
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { ok: false, error: "storage_failed" });

  put.mock.restore();
  assert.equal((await hub.fetch(whisperPost(DUO_TOKEN, { text: "ok" }))).status, 200);
});
