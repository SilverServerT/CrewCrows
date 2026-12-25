import {
  MAX_BODY_BYTES,
  PENDING_LIMIT,
  buildJob,
  checkAdminAuth,
  extractWhisperToken,
  hasPermission,
  ownerKeyFor,
  ownerPendingCount,
  pendingJobsForOwner,
  prunePending,
  readRequestJson,
  readWhisperJson,
  routeRequest,
  sha256Hex,
  validateAdminUserPayload,
  validateHelloMessage,
  validateWhisperPayload,
} from "./core.js";
import {
  MCP_TOOL_NAME,
  MCP_IMAGE_TOOL_NAME,
  buildInitializeResult,
  buildToolCallResult,
  buildToolListResult,
  mcpError,
  mcpResult,
} from "./mcp.js";

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };
const WS_OPEN = 1;
const HELLO_TIMEOUT_MS = 5000;
// One storage key per job: a single value (key included) is limited to 8 MB.
const PENDING_PREFIX = "pending:";
const LEGACY_PENDING_KEY = "pending";

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class WhisperHub {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    // ownerKey -> WebSocket (in-memory; DO is single-threaded)
    this.connections = new Map();
  }

  async readUsers() {
    const users = await this.state.storage.get("users");
    return isPlainObject(users) ? users : {};
  }

  async readOwnerIndex() {
    const index = await this.state.storage.get("ownerIndex");
    return isPlainObject(index) ? index : {};
  }

  async readPending() {
    await this.migrateLegacyPending();
    const stored = await this.state.storage.list({ prefix: PENDING_PREFIX });
    return Object.fromEntries(
      [...stored].map(([key, entry]) => [key.slice(PENDING_PREFIX.length), entry]),
    );
  }

  /** Split the older single "pending" value into one key per job. */
  async migrateLegacyPending() {
    const { storage } = this.state;
    const legacy = await storage.get(LEGACY_PENDING_KEY);
    if (legacy === undefined) return;
    // No await between these writes, so they are stored atomically.
    const entries = isPlainObject(legacy) ? Object.entries(legacy) : [];
    await Promise.all([
      ...entries.map(([jobId, entry]) => storage.put(PENDING_PREFIX + jobId, entry)),
      storage.delete(LEGACY_PENDING_KEY),
    ]);
  }

  async deletePending(jobIds) {
    await Promise.all(jobIds.map((jobId) => this.state.storage.delete(PENDING_PREFIX + jobId)));
  }

  /** Pending jobs still within their lifetime; expired ones are deleted. */
  async readLivePending(now) {
    const pending = await this.readPending();
    const live = prunePending(pending, now);
    await this.deletePending(Object.keys(pending).filter((jobId) => !(jobId in live)));
    return live;
  }

  /** Close and remove an owner's open /crew socket (admin update/removal). */
  closeOwnerSocket(ownerKey, reason) {
    const socket = this.connections.get(ownerKey);
    if (!socket) return;
    this.connections.delete(ownerKey);
    try {
      socket.close(4003, reason);
    } catch {
      // Socket may already be closed.
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const route = routeRequest(request.method, url.pathname);
    if (route.kind === "error") {
      return jsonResponse({ ok: false, error: route.error }, route.status);
    }
    if (route.kind === "health") {
      return jsonResponse({ ok: true, service: "crew-whisper-cloud" }, 200);
    }
    if (route.kind === "admin_users") {
      return this.handleAdminUsers(request, url, route.method);
    }
    if (route.kind === "whisper") {
      return this.handleWhisper(request);
    }
    if (route.kind === "mcp") {
      return this.handleMcp(request);
    }
    if (route.kind === "crew") {
      return this.handleCrewSocket(request);
    }
    return jsonResponse({ ok: false, error: "not_found" }, 404);
  }

  async handleAdminUsers(request, url, method) {
    const auth = checkAdminAuth(request.headers, this.env?.ADMIN_TOKEN);
    if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);

    if (method === "GET") {
      const crewFilterRaw = url.searchParams.get("crewId");
      const crewFilter =
        typeof crewFilterRaw === "string" && crewFilterRaw.trim().length > 0
          ? crewFilterRaw.trim()
          : null;
      const users = await this.readUsers();
      const list = Object.values(users)
        .filter((record) => isPlainObject(record))
        .filter((record) => crewFilter === null || record.crewId === crewFilter)
        .map((record) => ({
          ownerName: record.ownerName,
          crewId: record.crewId,
          ...(record.targetOwner ? { targetOwner: record.targetOwner } : {}),
          permissions: Array.isArray(record.permissions) ? record.permissions : [],
        }))
        .sort((a, b) => {
          const crewCmp = String(a.crewId).localeCompare(String(b.crewId));
          if (crewCmp !== 0) return crewCmp;
          return String(a.ownerName).localeCompare(String(b.ownerName));
        });
      return jsonResponse({ ok: true, users: list }, 200);
    }

    if (method === "POST") {
      const parsed = await readRequestJson(request, MAX_BODY_BYTES);
      if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
      const validated = validateAdminUserPayload(parsed.value);
      if (!validated.ok) {
        return jsonResponse({ ok: false, error: validated.error }, validated.status);
      }
      const { crewId, ownerName, targetOwner, token, permissions } = validated.value;
      const tokenHash = await sha256Hex(token);
      const ownerKey = ownerKeyFor(crewId, ownerName);

      const users = await this.readUsers();
      const ownerIndex = await this.readOwnerIndex();

      // Rotate: drop the previous token for this owner.
      const oldHash = ownerIndex[ownerKey];
      if (typeof oldHash === "string" && oldHash !== tokenHash) {
        delete users[oldHash];
      }

      // If this token hash was attached to a different owner, clean that index entry.
      const existingRecord = users[tokenHash];
      let previousOwnerKey = null;
      if (isPlainObject(existingRecord)) {
        const existingKey = ownerKeyFor(existingRecord.crewId, existingRecord.ownerName);
        if (existingKey !== ownerKey) {
          delete ownerIndex[existingKey];
          previousOwnerKey = existingKey;
        }
      }

      users[tokenHash] = {
        ownerName,
        crewId,
        ...(targetOwner ? { targetOwner } : {}),
        permissions: [...permissions],
      };
      ownerIndex[ownerKey] = tokenHash;

      await this.state.storage.put("users", users);
      await this.state.storage.put("ownerIndex", ownerIndex);

      // Token rotation / permission changes must not leave the old open
      // WebSocket receiving whispers: drop and close it after saving.
      this.closeOwnerSocket(ownerKey, "updated");
      // The token now belongs to someone else, so its old owner has none.
      if (previousOwnerKey) this.closeOwnerSocket(previousOwnerKey, "removed");

      // Never echo the token or its hash.
      return jsonResponse(
        {
          ok: true,
          ownerName,
          crewId,
          ...(targetOwner ? { targetOwner } : {}),
          permissions,
        },
        200,
      );
    }

    if (method === "DELETE") {
      const crewIdRaw = url.searchParams.get("crewId");
      const ownerNameRaw = url.searchParams.get("ownerName");
      const crewId = typeof crewIdRaw === "string" ? crewIdRaw.trim() : "";
      const ownerName = typeof ownerNameRaw === "string" ? ownerNameRaw.trim() : "";
      if (crewId.length < 1 || crewId.length > 64) {
        return jsonResponse({ ok: false, error: "invalid_crew_id" }, 400);
      }
      if (ownerName.length < 1 || ownerName.length > 64) {
        return jsonResponse({ ok: false, error: "invalid_owner_name" }, 400);
      }
      const ownerKey = ownerKeyFor(crewId, ownerName);

      const users = await this.readUsers();
      const ownerIndex = await this.readOwnerIndex();
      const tokenHash = ownerIndex[ownerKey];
      if (typeof tokenHash !== "string" || !isPlainObject(users[tokenHash])) {
        return jsonResponse({ ok: false, error: "not_found" }, 404);
      }

      delete users[tokenHash];
      delete ownerIndex[ownerKey];

      const pending = await this.readPending();
      // Those waiting for this user and those this user sent.
      const jobIds = Object.entries(pending)
        .filter(([, entry]) => entry?.ownerKey === ownerKey || entry?.senderKey === ownerKey)
        .map(([jobId]) => jobId);

      await this.state.storage.put("users", users);
      await this.state.storage.put("ownerIndex", ownerIndex);
      await this.deletePending(jobIds);

      this.closeOwnerSocket(ownerKey, "removed");

      return jsonResponse({ ok: true, ownerName, crewId }, 200);
    }

    return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  }

  async authenticateSend(request) {
    const token = extractWhisperToken(request.headers);
    if (!token) return { ok: false, status: 401, error: "unauthorized" };

    const tokenHash = await sha256Hex(token);
    const users = await this.readUsers();
    const record = users[tokenHash];
    if (!isPlainObject(record)) return { ok: false, status: 401, error: "unauthorized" };
    if (!hasPermission(record, "send")) {
      return { ok: false, status: 403, error: "forbidden" };
    }
    return { ok: true, record };
  }

  async queueWhisper(record, payload) {
    const validated = validateWhisperPayload(payload, record);
    if (!validated.ok) {
      return { ok: false, status: validated.status, error: validated.error };
    }

    const now = Date.now();
    const job = buildJob(validated.value, { now });
    const targetOwner =
      typeof record.targetOwner === "string" && record.targetOwner.trim()
        ? record.targetOwner.trim()
        : record.ownerName;
    const ownerKey = ownerKeyFor(record.crewId, targetOwner);

    try {
      const pending = await this.readLivePending(now);
      if (ownerPendingCount(pending, ownerKey) >= PENDING_LIMIT) {
        return { ok: false, status: 429, error: "queue_full" };
      }
      const senderKey = ownerKeyFor(record.crewId, record.ownerName);
      await this.state.storage.put(PENDING_PREFIX + job.id, { job, ownerKey, senderKey });
    } catch (error) {
      // Error name only: never log whisper text or tokens.
      console.error("whisper queue storage failed", error?.name);
      return { ok: false, status: 503, error: "storage_failed" };
    }

    let queued = true;
    const socket = this.connections.get(ownerKey);
    if (socket && socket.readyState === WS_OPEN) {
      try {
        socket.send(JSON.stringify({ type: "whisper", job }));
        queued = false;
      } catch {
        queued = true;
      }
    }

    return {
      ok: true,
      id: job.id,
      queued,
      ownerName: targetOwner,
      image: Boolean(job.image),
    };
  }

  async handleWhisper(request) {
    const auth = await this.authenticateSend(request);
    if (!auth.ok) {
      return jsonResponse({ ok: false, error: auth.error }, auth.status);
    }

    const parsed = await readWhisperJson(request);
    if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, parsed.status);

    const result = await this.queueWhisper(auth.record, parsed.value);
    if (!result.ok) {
      return jsonResponse({ ok: false, error: result.error }, result.status);
    }
    return jsonResponse({ ok: true, id: result.id, queued: result.queued }, 200);
  }

  async handleMcp(request) {
    const auth = await this.authenticateSend(request);
    if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);

    const parsed = await readWhisperJson(request);
    if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, parsed.status);

    const message = parsed.value;
    const hasId = Object.prototype.hasOwnProperty.call(message, "id");
    const id = message.id;
    const method = typeof message.method === "string" ? message.method : "";

    if (!hasId) {
      // JSON-RPC notification (e.g. notifications/initialized): accept quietly.
      return new Response(null, { status: 202 });
    }
    if (!method) {
      return jsonResponse(mcpError(id, -32600, "Invalid Request"), 400);
    }

    if (method === "initialize") {
      return jsonResponse(
        mcpResult(id, buildInitializeResult(message.params)),
        200,
      );
    }
    if (method === "ping") {
      return jsonResponse(mcpResult(id, {}), 200);
    }
    if (method === "tools/list") {
      return jsonResponse(mcpResult(id, buildToolListResult()), 200);
    }
    if (method === "tools/call") {
      const params = isPlainObject(message.params) ? message.params : {};
      const args = isPlainObject(params.arguments) ? params.arguments : {};
      if (params.name === MCP_TOOL_NAME) {
        const result = await this.queueWhisper(auth.record, args);
        return jsonResponse(
          mcpResult(id, buildToolCallResult(result)),
          200,
        );
      }
      if (params.name === MCP_IMAGE_TOOL_NAME) {
        const mapped = {
          ...args,
          text: typeof args.caption === "string" ? args.caption : "",
          imageName: typeof args.name === "string" ? args.name : undefined,
        };
        const result = await this.queueWhisper(auth.record, mapped);
        return jsonResponse(
          mcpResult(id, buildToolCallResult(result)),
          200,
        );
      }
      return jsonResponse(
        mcpError(id, -32602, `Unknown tool: ${String(params.name ?? "")}`),
        200,
      );
    }
    if (method === "resources/list") {
      return jsonResponse(mcpResult(id, { resources: [] }), 200);
    }
    if (method === "prompts/list") {
      return jsonResponse(mcpResult(id, { prompts: [] }), 200);
    }
    return jsonResponse(mcpError(id, -32601, `Method not found: ${method}`), 200);
  }

  handleCrewSocket(request) {
    const upgrade = request.headers.get("Upgrade");
    if (!upgrade || upgrade.toLowerCase() !== "websocket") {
      return jsonResponse({ ok: false, error: "upgrade_required" }, 400);
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();

    let authed = false;
    let ownerKey = null;
    let closed = false;
    let messageChain = Promise.resolve();

    const safeSend = (payload) => {
      try {
        if (server.readyState === WS_OPEN) {
          server.send(JSON.stringify(payload));
        }
      } catch {
        // Ignore sends to a closing socket.
      }
    };

    const closeUnauthorized = () => {
      if (closed) return;
      closed = true;
      clearTimeout(helloTimeout);
      safeSend({ type: "error", error: "unauthorized" });
      try {
        server.close(4401, "unauthorized");
      } catch {
        // Already closed.
      }
    };

    const helloTimeout = setTimeout(() => {
      if (!authed) closeUnauthorized();
    }, HELLO_TIMEOUT_MS);

    const cleanupSocket = () => {
      clearTimeout(helloTimeout);
      if (ownerKey && this.connections.get(ownerKey) === server) {
        this.connections.delete(ownerKey);
      }
    };
    server.addEventListener("close", cleanupSocket);
    server.addEventListener("error", cleanupSocket);

    const processMessage = async (raw) => {
      if (closed) return;
      let message;
      if (typeof raw === "string") {
        try {
          message = JSON.parse(raw);
        } catch {
          if (!authed) closeUnauthorized();
          return;
        }
      } else {
        if (!authed) closeUnauthorized();
        return;
      }
      if (!isPlainObject(message)) {
        if (!authed) closeUnauthorized();
        return;
      }

      if (!authed) {
        const hello = validateHelloMessage(message);
        if (!hello) {
          closeUnauthorized();
          return;
        }
        const tokenHash = await sha256Hex(hello.token);
        const users = await this.readUsers();
        const record = users[tokenHash];
        if (
          !isPlainObject(record) ||
          record.crewId !== hello.crewId ||
          !hasPermission(record, "receive")
        ) {
          closeUnauthorized();
          return;
        }

        authed = true;
        clearTimeout(helloTimeout);
        ownerKey = ownerKeyFor(record.crewId, record.ownerName);

        const previous = this.connections.get(ownerKey);
        this.connections.set(ownerKey, server);
        if (previous && previous !== server) {
          try {
            previous.close(4001, "replaced");
          } catch {
            // Previous socket may already be gone.
          }
        }

        safeSend({ type: "ready", ownerName: record.ownerName, crewId: record.crewId });

        const pending = await this.readLivePending(Date.now());
        for (const job of pendingJobsForOwner(pending, ownerKey)) {
          safeSend({ type: "whisper", job });
        }
        return;
      }

      if (message.type === "ack" && typeof message.id === "string") {
        const pending = await this.readPending();
        const entry = pending[message.id];
        if (isPlainObject(entry) && entry.ownerKey === ownerKey) {
          await this.deletePending([message.id]);
        }
        return;
      }
      if (message.type === "ping") {
        safeSend({ type: "pong" });
      }
    };

    server.addEventListener("message", (event) => {
      const raw = event.data;
      messageChain = messageChain
        .then(() => processMessage(raw))
        .catch(() => {
          // Do not leak details or crash the DO on malformed input.
          if (!authed) closeUnauthorized();
        });
    });

    return new Response(null, { status: 101, webSocket: client });
  }
}
