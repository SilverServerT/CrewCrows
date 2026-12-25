import test from "node:test";
import assert from "node:assert/strict";

import {
  ALLOWED_PERMISSIONS,
  MAX_BODY_BYTES,
  PENDING_LIMIT,
  PENDING_TTL_MS,
  buildJob,
  checkAdminAuth,
  extractAdminToken,
  extractWhisperToken,
  hasPermission,
  ownerKeyFor,
  ownerPendingCount,
  parseJsonBody,
  pendingJobsForOwner,
  prunePending,
  routeRequest,
  sha256Hex,
  timingSafeEqual,
  validateAdminUserPayload,
  validateHelloMessage,
  validateWhisperPayload,
} from "../src/core.js";

const headers = (map = {}) => new Headers(map);

test("sha256Hex matches known vector and is deterministic", async () => {
  const hash = await sha256Hex("abc");
  assert.equal(hash, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(hash.length, 64);
  assert.equal(await sha256Hex("abc"), hash);
  assert.notEqual(await sha256Hex("abd"), hash);
  await assert.rejects(() => sha256Hex(42), TypeError);
});

test("timingSafeEqual compares strings", () => {
  assert.equal(timingSafeEqual("secret", "secret"), true);
  assert.equal(timingSafeEqual("secret", "secreT"), false);
  assert.equal(timingSafeEqual("secret", "secret1"), false);
  assert.equal(timingSafeEqual("", ""), true);
});

test("admin auth: missing ADMIN_TOKEN -> 503, wrong/missing -> 401, valid -> ok", () => {
  assert.deepEqual(checkAdminAuth(headers({ "X-Admin-Token": "x" }), ""), {
    ok: false,
    status: 503,
    error: "admin_not_configured",
  });
  assert.deepEqual(checkAdminAuth(headers({ "X-Admin-Token": "x" }), undefined), {
    ok: false,
    status: 503,
    error: "admin_not_configured",
  });
  assert.deepEqual(checkAdminAuth(headers({}), "admin-secret"), {
    ok: false,
    status: 401,
    error: "unauthorized",
  });
  assert.equal(checkAdminAuth(headers({ "X-Admin-Token": "wrong" }), "admin-secret").status, 401);
  assert.deepEqual(checkAdminAuth(headers({ "X-Admin-Token": "admin-secret" }), "admin-secret"), {
    ok: true,
  });
  assert.deepEqual(
    checkAdminAuth(headers({ Authorization: "Bearer admin-secret" }), "admin-secret"),
    { ok: true },
  );
});

test("token header extraction supports custom headers and Bearer", () => {
  assert.equal(extractAdminToken(headers({ "X-Admin-Token": " a " })), "a");
  assert.equal(extractAdminToken(headers({ Authorization: "Bearer  b " })), "b");
  assert.equal(extractWhisperToken(headers({ "X-Whisper-Token": "c" })), "c");
  assert.equal(extractWhisperToken(headers({ Authorization: "bearer d" })), "d");
  assert.equal(extractWhisperToken(headers({})), null);
});

test("validateAdminUserPayload accepts valid payload and defaults permissions", () => {
  const result = validateAdminUserPayload({
    crewId: " room-1 ",
    ownerName: " Alice ",
    token: "0123456789abcdef",
  });
  assert.deepEqual(result, {
    ok: true,
    value: {
      crewId: "room-1",
      ownerName: "Alice",
      token: "0123456789abcdef",
      permissions: ["receive"],
    },
  });
});

test("validateAdminUserPayload validates permissions subset and dedupes", () => {
  const result = validateAdminUserPayload({
    crewId: "room",
    ownerName: "Agent",
    token: "0123456789abcdef",
    permissions: ["send", "public", "send"],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.permissions, ["send", "public"]);
  assert.deepEqual(ALLOWED_PERMISSIONS, ["send", "receive", "public"]);

  for (const bad of [["admin"], ["send", 1], "send", null]) {
    const res = validateAdminUserPayload({
      crewId: "room",
      ownerName: "Agent",
      token: "0123456789abcdef",
      permissions: bad,
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
  }
});

test("validateAdminUserPayload rejects bad fields", () => {
  const base = { crewId: "room", ownerName: "Alice", token: "0123456789abcdef" };
  const cases = [
    [{ ...base, crewId: "   " }, "invalid_crew_id"],
    [{ ...base, crewId: "a".repeat(65) }, "invalid_crew_id"],
    [{ ...base, crewId: 5 }, "invalid_crew_id"],
    [{ ...base, ownerName: "" }, "invalid_owner_name"],
    [{ ...base, ownerName: "a".repeat(65) }, "invalid_owner_name"],
    [{ ...base, token: "short" }, "invalid_token"],
    [{ ...base, token: "a".repeat(257) }, "invalid_token"],
    [{ ...base, token: 1234567890123456 }, "invalid_token"],
  ];
  for (const [payload, error] of cases) {
    const res = validateAdminUserPayload(payload);
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
    assert.equal(res.error, error);
  }
  assert.equal(validateAdminUserPayload(null).status, 400);
  assert.equal(validateAdminUserPayload([]).status, 400);
});

const receiveRecord = {
  ownerName: "Alice",
  crewId: "room",
  permissions: ["receive"],
};
const sendRecord = {
  ownerName: "Alice",
  crewId: "room",
  permissions: ["send", "receive", "public"],
};

test("hasPermission checks record permission arrays", () => {
  assert.equal(hasPermission(receiveRecord, "receive"), true);
  assert.equal(hasPermission(receiveRecord, "send"), false);
  assert.equal(hasPermission(sendRecord, "public"), true);
  assert.equal(hasPermission(null, "receive"), false);
  assert.equal(hasPermission({}, "receive"), false);
});

test("validateWhisperPayload validates and trims text fields", () => {
  const res = validateWhisperPayload(
    { text: "  hello world  ", sender: "  Bob  ", channelId: "general_1" },
    sendRecord,
  );
  assert.deepEqual(res, {
    ok: true,
    value: {
      text: "hello world",
      public: false,
      sender: "Bob",
      channelId: "general_1",
    },
  });

  const empty = validateWhisperPayload({ text: "hi", sender: "   " }, receiveRecord);
  assert.equal(empty.ok, true);
  assert.equal("sender" in empty.value, false);
});

test("validateWhisperPayload caps text, sender, channelId, to", () => {
  assert.equal(validateWhisperPayload({ text: "a".repeat(2500) }, receiveRecord).ok, true);
  assert.equal(validateWhisperPayload({ text: "a".repeat(2501) }, receiveRecord).status, 400);
  assert.equal(validateWhisperPayload({ text: "   " }, receiveRecord).status, 400);
  assert.equal(validateWhisperPayload({ text: 5 }, receiveRecord).status, 400);

  assert.equal(validateWhisperPayload({ text: "hi", sender: "a".repeat(80) }, receiveRecord).ok, true);
  assert.equal(validateWhisperPayload({ text: "hi", sender: "a".repeat(81) }, receiveRecord).status, 400);
  assert.equal(validateWhisperPayload({ text: "hi", sender: 5 }, receiveRecord).status, 400);

  for (const good of ["a", "A1", "room-1_x"]) {
    assert.equal(
      validateWhisperPayload({ text: "hi", channelId: good }, receiveRecord).ok,
      true,
    );
  }
  for (const bad of ["-bad", "_bad", "has space", "a/b", "a".repeat(65), ""]) {
    const res = validateWhisperPayload({ text: "hi", channelId: bad }, receiveRecord);
    assert.equal(res.status, 400, `channelId ${bad}`);
  }

  assert.equal(validateWhisperPayload({ text: "hi", to: "Alice" }, receiveRecord).ok, true);
  const wrongTarget = validateWhisperPayload({ text: "hi", to: "Bob" }, receiveRecord);
  assert.deepEqual(wrongTarget, { ok: false, status: 403, error: "forbidden_target" });
  assert.equal(validateWhisperPayload({ text: "hi", to: "a".repeat(65) }, receiveRecord).status, 400);
});

test("validateWhisperPayload gates public flag on permission", () => {
  const denied = validateWhisperPayload({ text: "hi", public: true }, receiveRecord);
  assert.deepEqual(denied, { ok: false, status: 403, error: "public_not_allowed" });
  const allowed = validateWhisperPayload({ text: "hi", public: true }, sendRecord);
  assert.equal(allowed.ok, true);
  assert.equal(allowed.value.public, true);
  assert.equal(validateWhisperPayload({ text: "hi", public: "yes" }, sendRecord).status, 400);
});

test("a picture is seen by the whole crew, so it needs the public permission", () => {
  const image = "data:image/png;base64," + "A".repeat(40);
  const sendOnly = { ...sendRecord, permissions: ["send"] };
  for (const body of [{ image }, { image, text: "caption" }, { image, public: false }]) {
    assert.deepEqual(validateWhisperPayload(body, sendOnly), {
      ok: false,
      status: 403,
      error: "public_not_allowed",
    });
    assert.equal(validateWhisperPayload(body, sendRecord).ok, true);
  }
  assert.equal(validateWhisperPayload({ text: "hi" }, sendOnly).ok, true);
});

test("buildJob produces spec shape", () => {
  const job = buildJob(
    { text: "hello", public: false, sender: "Bob", channelId: "general" },
    { id: "w-fixed", now: 12345 },
  );
  assert.deepEqual(job, {
    id: "w-fixed",
    text: "hello",
    public: false,
    sender: "Bob",
    channelId: "general",
    ts: 12345,
  });

  const random = buildJob({ text: "hi", public: true });
  assert.match(random.id, /^w-[0-9a-f-]{36}$/);
  assert.equal(typeof random.ts, "number");
  assert.equal("sender" in random, false);
  assert.equal("channelId" in random, false);
});

test("parseJsonBody enforces 16KB cap and rejects invalid JSON", () => {
  const body = JSON.stringify({ text: "hello" });
  const exact = body + " ".repeat(MAX_BODY_BYTES - new TextEncoder().encode(body).length);
  assert.equal(new TextEncoder().encode(exact).length, MAX_BODY_BYTES);
  assert.equal(parseJsonBody(exact).ok, true);

  const tooBig = exact + " ";
  const res = parseJsonBody(tooBig);
  assert.deepEqual(res, { ok: false, status: 413, error: "payload_too_large" });

  assert.equal(parseJsonBody("{nope").status, 400);
  assert.equal(parseJsonBody("[1,2]").status, 400);
  assert.equal(parseJsonBody("null").status, 400);
});

test("pending queue pruning, ordering, and per-owner limit", () => {
  const now = 1_000_000;
  const ownerA = ownerKeyFor("room", "Alice");
  const ownerB = ownerKeyFor("room", "Bob");
  const pending = {
    old: { ownerKey: ownerA, job: { id: "old", ts: now - PENDING_TTL_MS - 1 } },
    fresh2: { ownerKey: ownerA, job: { id: "fresh2", ts: now - 10 } },
    fresh1: { ownerKey: ownerA, job: { id: "fresh1", ts: now - 20 } },
    edge: { ownerKey: ownerA, job: { id: "edge", ts: now - PENDING_TTL_MS } },
    other: { ownerKey: ownerB, job: { id: "other", ts: now } },
    broken: { ownerKey: ownerA, job: { id: "broken", ts: "nope" } },
  };
  const pruned = prunePending(pending, now);
  assert.deepEqual(Object.keys(pruned).sort(), ["edge", "fresh1", "fresh2", "other"]);
  assert.equal(ownerPendingCount(pruned, ownerA), 3);
  assert.equal(ownerPendingCount(pruned, ownerB), 1);
  assert.deepEqual(
    pendingJobsForOwner(pruned, ownerA).map((job) => job.id),
    ["edge", "fresh1", "fresh2"],
  );

  const full = {};
  for (let i = 0; i < PENDING_LIMIT; i += 1) {
    full[`j${i}`] = { ownerKey: ownerA, job: { id: `j${i}`, ts: now - i } };
  }
  assert.equal(ownerPendingCount(full, ownerA), PENDING_LIMIT);
  assert.equal(ownerPendingCount(prunePending(full, now), ownerA), PENDING_LIMIT);
  assert.equal(ownerPendingCount(prunePending(full, now + PENDING_TTL_MS + 1), ownerA), 0);
});

test("validateHelloMessage validates hello shape", () => {
  assert.deepEqual(validateHelloMessage({ type: "hello", token: "t", crewId: "room" }), {
    token: "t",
    crewId: "room",
  });
  assert.equal(validateHelloMessage({ type: "hi", token: "t", crewId: "room" }), null);
  assert.equal(validateHelloMessage({ type: "hello", token: "", crewId: "room" }), null);
  assert.equal(validateHelloMessage({ type: "hello", token: "t", crewId: 5 }), null);
  assert.equal(validateHelloMessage("hello"), null);
});

test("routeRequest routes paths, rejects OPTIONS and wrong methods", () => {
  assert.deepEqual(routeRequest("GET", "/health"), { kind: "health" });
  assert.deepEqual(routeRequest("POST", "/whisper"), { kind: "whisper" });
  assert.deepEqual(routeRequest("GET", "/crew"), { kind: "crew" });
  assert.deepEqual(routeRequest("GET", "/admin/users"), {
    kind: "admin_users",
    method: "GET",
  });
  assert.deepEqual(routeRequest("POST", "/admin/users"), {
    kind: "admin_users",
    method: "POST",
  });
  assert.deepEqual(routeRequest("DELETE", "/admin/users"), {
    kind: "admin_users",
    method: "DELETE",
  });

  for (const [method, path] of [
    ["GET", "/whisper"],
    ["POST", "/crew"],
    ["PUT", "/admin/users"],
    ["OPTIONS", "/whisper"],
    ["OPTIONS", "/anything"],
    ["POST", "/health"],
  ]) {
    assert.deepEqual(routeRequest(method, path), {
      kind: "error",
      status: 405,
      error: "method_not_allowed",
    });
  }
  assert.deepEqual(routeRequest("GET", "/nope"), {
    kind: "error",
    status: 404,
    error: "not_found",
  });
});
