import { AgentExecError } from "./agentExec";
import { connectionAuthHeaders } from "./connections";
import { templateById } from "./connectionTemplates";
import { agentRequest, type AgentTransportDeps } from "./agentTransport";
import type { AgentJobProvenance } from "./agentJobAuth";

/**
 * OpenCode server execution adapter.
 *
 * Verified against local `opencode serve` v2.4.2:
 *  - v2 API: GET /api/info → { version, pid, ... }
 *  - session create: POST /api/session → { data: { id, ... } }
 *  - prompt: POST /api/session/{id}/prompt { text } → { data: { id, time.created, ... } }
 *  - messages: GET /api/session/{id}/message?order=desc&limit=100 →
 *      { data: [newest-first Session.Message.Info...] }, where assistant
 *      content is [{ type: "text" | "reasoning" | "tool", ... }] and a
 *      turn ends with { type: "idle", outcome: "succeeded"|"failed"|"interrupted" }
 *  - permissions: GET /api/session/{id}/permission → { data: [...] }
 *  - model list: GET /api/model → { data: [{ providerID, id, modelID, ... }] }
 *  - model switch: POST /api/session/{id}/model { model: { providerID, id } }
 *  - interrupt: POST /api/session/{id}/interrupt
 *
 * Older servers (v1) are detected via GET /global/health returning JSON
 * (v2 serves the web app HTML there) and use /session + /session/{id}/message.
 *
 * Session policy: jobs of this device's user reuse one session per
 * connection id in module memory, recreated when the server answers 404 on
 * the stale session. Every other job gets a fresh session that is never
 * stored, so requesters cannot read or steer each other's conversation.
 * Permission
 * prompts are never auto-approved: hitting one returns a clear error and
 * best-effort interrupts the turn (interactive approval is a follow-up).
 */

export type OpenCodeApiVersion = "v2" | "v1";

export type RunOpenCodeJobInput = {
  baseUrl: string;
  connectionId: string;
  prompt: string;
  model?: string;
  secret?: string;
  username?: string;
  /** Only "local" jobs may continue the stored session. */
  provenance?: AgentJobProvenance;
};

export type RunOpenCodeJobDeps = AgentTransportDeps & {
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export const OPENCODE_EXEC_TIMEOUT_MS = 180_000;
const OPENCODE_POLL_INTERVAL_MS = 500;
const OPENCODE_MESSAGES_LIMIT = 50;
const REQUEST_TIMEOUT_CAP_MS = 30_000;

export type CachedOpenCodeSession = {
  baseUrl: string;
  version: OpenCodeApiVersion;
  sessionId: string;
};

type SessionStore = Map<string, CachedOpenCodeSession>;

/** Sessions of this device's user; other jobs use a throwaway store. */
const localSessions: SessionStore = new Map();

export function clearOpenCodeSessionCache(): void {
  localSessions.clear();
}

function openCodeAuthHeaders(
  secret?: string,
  username?: string,
): Record<string, string> {
  const tpl = templateById("opencode");
  if (tpl) return connectionAuthHeaders(tpl, secret, username);
  const value = typeof secret === "string" ? secret.trim() : "";
  if (!value) return {};
  const user =
    (typeof username === "string" ? username.trim() : "") || "opencode";
  const bytes = new TextEncoder().encode(`${user}:${value}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return { Authorization: `Basic ${btoa(binary)}` };
}

function authError(status: number): AgentExecError {
  return new AgentExecError(
    "auth",
    `Auth rejected by the OpenCode server (HTTP ${status}) — check the credential.`,
    status,
  );
}

function httpError(status: number): AgentExecError {
  return new AgentExecError(
    "http",
    `The OpenCode server returned HTTP ${status}.`,
    status,
  );
}

function parseJson(bodyText: string): unknown | undefined {
  try {
    return JSON.parse(bodyText);
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function requestTimeout(remainingMs: number): number {
  return Math.max(100, Math.min(remainingMs, REQUEST_TIMEOUT_CAP_MS));
}

function baseOf(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

async function detectVersion(
  base: string,
  authHeaders: Record<string, string>,
  deps: RunOpenCodeJobDeps,
  remaining: () => number,
): Promise<OpenCodeApiVersion> {
  const info = await agentRequest(
    {
      url: `${base}/api/info`,
      method: "GET",
      headers: authHeaders,
      timeoutMs: requestTimeout(remaining()),
    },
    deps,
  );
  if (info.status === 401 || info.status === 403) throw authError(info.status);
  if (info.status >= 200 && info.status < 300) {
    const parsed = asRecord(parseJson(info.bodyText));
    if (parsed && !("_tag" in parsed)) {
      if (
        typeof parsed.version === "string" ||
        Array.isArray(parsed.urls) ||
        typeof parsed.pid === "number"
      ) {
        return "v2";
      }
    }
  }

  const health = await agentRequest(
    {
      url: `${base}/global/health`,
      method: "GET",
      headers: authHeaders,
      timeoutMs: requestTimeout(remaining()),
    },
    deps,
  );
  if (health.status === 401 || health.status === 403) {
    throw authError(health.status);
  }
  if (health.status >= 200 && health.status < 300) {
    const parsed = asRecord(parseJson(health.bodyText));
    if (parsed && !("_tag" in parsed)) return "v1";
  }
  throw new AgentExecError(
    "bad-response",
    "Couldn't reach an OpenCode server at that URL (no /api/info or /global/health answered).",
  );
}

type V2ModelRef = { providerID: string; id: string };
type V1ModelRef = { providerID: string; modelID: string };

async function resolveV2ModelRef(
  base: string,
  model: string,
  authHeaders: Record<string, string>,
  deps: RunOpenCodeJobDeps,
  remaining: () => number,
): Promise<V2ModelRef> {
  const res = await agentRequest(
    {
      url: `${base}/api/model`,
      method: "GET",
      headers: authHeaders,
      timeoutMs: requestTimeout(remaining()),
    },
    deps,
  );
  if (res.status === 401 || res.status === 403) throw authError(res.status);
  if (res.status >= 200 && res.status < 300) {
    const parsed = asRecord(parseJson(res.bodyText));
    const list = parsed && Array.isArray(parsed.data) ? parsed.data : null;
    if (list) {
      for (const item of list) {
        const rec = asRecord(item);
        if (!rec) continue;
        const providerID =
          typeof rec.providerID === "string" ? rec.providerID : "";
        const modelID =
          typeof rec.modelID === "string" && rec.modelID
            ? rec.modelID
            : typeof rec.id === "string"
              ? rec.id
              : "";
        if (!providerID || !modelID) continue;
        const rawId = typeof rec.id === "string" ? rec.id : "";
        if (
          `${providerID}/${modelID}` === model ||
          modelID === model ||
          (rawId && rawId === model)
        ) {
          return { providerID, id: modelID };
        }
      }
      if (model.includes("/")) {
        const idx = model.indexOf("/");
        return {
          providerID: model.slice(0, idx),
          id: model.slice(idx + 1),
        };
      }
      throw new AgentExecError(
        "config",
        `Model "${model}" isn't available on the OpenCode server.`,
      );
    }
  }
  if (model.includes("/")) {
    const idx = model.indexOf("/");
    return { providerID: model.slice(0, idx), id: model.slice(idx + 1) };
  }
  throw new AgentExecError(
    "config",
    "Model must look like provider/model for this OpenCode server.",
  );
}

async function resolveV1ModelRef(
  base: string,
  model: string,
  authHeaders: Record<string, string>,
  deps: RunOpenCodeJobDeps,
  remaining: () => number,
): Promise<V1ModelRef> {
  let listAvailable = false;
  try {
    const res = await agentRequest(
      {
        url: `${base}/config/providers`,
        method: "GET",
        headers: authHeaders,
        timeoutMs: requestTimeout(remaining()),
      },
      deps,
    );
    if (res.status === 401 || res.status === 403) throw authError(res.status);
    if (res.status >= 200 && res.status < 300) {
      const parsed = asRecord(parseJson(res.bodyText));
      const raw = parsed?.data ?? parsed;
      const rawObj = asRecord(raw);
      const providers = Array.isArray(raw)
        ? raw
        : Array.isArray(rawObj?.providers)
          ? rawObj.providers
          : null;
      if (providers) {
        listAvailable = true;
        for (const p of providers) {
          const prec = asRecord(p);
          if (!prec) continue;
          const providerID =
            typeof prec.id === "string" ? prec.id : "";
          if (!providerID) continue;
          const models = prec.models;
          if (Array.isArray(models)) {
            for (const m of models) {
              const mrec = asRecord(m);
              const id =
                typeof mrec?.id === "string"
                  ? mrec.id
                  : typeof m === "string"
                    ? m
                    : "";
              if (id && (`${providerID}/${id}` === model || id === model)) {
                return { providerID, modelID: id };
              }
            }
          } else if (models && typeof models === "object") {
            for (const id of Object.keys(models as Record<string, unknown>)) {
              if (`${providerID}/${id}` === model || id === model) {
                return { providerID, modelID: id };
              }
            }
          }
        }
      }
    }
  } catch (err) {
    if (err instanceof AgentExecError && err.code === "auth") throw err;
    // Fall through to provider/model parsing below.
  }
  if (model.includes("/")) {
    const idx = model.indexOf("/");
    return {
      providerID: model.slice(0, idx),
      modelID: model.slice(idx + 1),
    };
  }
  if (listAvailable) {
    throw new AgentExecError(
      "config",
      `Model "${model}" isn't available on the OpenCode server.`,
    );
  }
  throw new AgentExecError(
    "config",
    "Model must look like provider/model for this OpenCode server.",
  );
}

function sessionIdFrom(value: unknown): string {
  const rec = asRecord(value);
  if (!rec) return "";
  const data = asRecord(rec.data);
  if (data && typeof data.id === "string" && data.id) return data.id;
  return typeof rec.id === "string" ? rec.id : "";
}

async function createSession(
  base: string,
  version: OpenCodeApiVersion,
  authHeaders: Record<string, string>,
  modelRef: V2ModelRef | V1ModelRef | null,
  deps: RunOpenCodeJobDeps,
  remaining: () => number,
): Promise<string> {
  const isV2 = version === "v2";
  const url = isV2 ? `${base}/api/session` : `${base}/session`;
  const payload: Record<string, unknown> = { title: "Crew shared agent" };
  if (isV2 && modelRef) payload.model = modelRef;
  const res = await agentRequest(
    {
      url,
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders },
      body: JSON.stringify(payload),
      timeoutMs: requestTimeout(remaining()),
    },
    deps,
  );
  if (res.status === 401 || res.status === 403) throw authError(res.status);
  if (res.status < 200 || res.status >= 300) throw httpError(res.status);
  const id = sessionIdFrom(parseJson(res.bodyText));
  if (!id) {
    throw new AgentExecError(
      "bad-response",
      "The OpenCode server returned an unreadable response.",
    );
  }
  return id;
}

async function switchV2Model(
  base: string,
  sessionId: string,
  modelRef: V2ModelRef,
  authHeaders: Record<string, string>,
  deps: RunOpenCodeJobDeps,
  remaining: () => number,
): Promise<number> {
  const res = await agentRequest(
    {
      url: `${base}/api/session/${encodeURIComponent(sessionId)}/model`,
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders },
      body: JSON.stringify({ model: modelRef }),
      timeoutMs: requestTimeout(remaining()),
    },
    deps,
  );
  if (res.status === 401 || res.status === 403) throw authError(res.status);
  if (res.status === 404) return 404;
  if (res.status < 200 || res.status >= 300) throw httpError(res.status);
  return res.status;
}

/** Stop the session's current turn on the server. */
async function interruptSession(
  base: string,
  version: OpenCodeApiVersion,
  sessionId: string,
  authHeaders: Record<string, string>,
  deps: RunOpenCodeJobDeps,
): Promise<void> {
  try {
    await agentRequest(
      {
        url:
          version === "v2"
            ? `${base}/api/session/${encodeURIComponent(sessionId)}/interrupt`
            : `${base}/session/${encodeURIComponent(sessionId)}/abort`,
        method: "POST",
        headers: { "content-type": "application/json", ...authHeaders },
        body: "{}",
        timeoutMs: 2_000,
      },
      // The run's own signal may be what brought us here.
      { ...deps, signal: undefined },
    );
  } catch {
    // Interrupt is best-effort cleanup; the caller reports the real error.
  }
}

type V2PollResult = string;

function v2ResultFromMessages(
  newerNewestFirst: Array<Record<string, unknown>>,
): V2PollResult {
  const idle = newerNewestFirst.find((m) => m.type === "idle");
  if (!idle) {
    throw new AgentExecError(
      "bad-response",
      "The OpenCode server returned an unreadable response.",
    );
  }
  const outcome = typeof idle.outcome === "string" ? idle.outcome : "succeeded";
  if (outcome === "failed") {
    const err = asRecord(idle.error);
    const status = typeof err?.status === "number" ? err.status : undefined;
    if (status === 401 || status === 403) {
      throw new AgentExecError(
        "auth",
        `Auth rejected by the OpenCode agent's model provider (HTTP ${status}).`,
        status,
      );
    }
    if (status !== undefined) {
      throw new AgentExecError(
        "http",
        `The OpenCode agent failed to complete the job (HTTP ${status}).`,
        status,
      );
    }
    throw new AgentExecError(
      "bad-response",
      "The OpenCode agent failed to complete the job.",
    );
  }
  if (outcome === "interrupted") {
    throw new AgentExecError(
      "bad-response",
      "The OpenCode job was interrupted.",
    );
  }

  const chronological = [...newerNewestFirst].reverse();
  const assistants = chronological.filter((m) => m.type === "assistant");
  for (const assistant of assistants) {
    const err = asRecord(assistant.error);
    if (!err) continue;
    const status = typeof err.status === "number" ? err.status : undefined;
    if (status === 401 || status === 403) {
      throw new AgentExecError(
        "auth",
        `Auth rejected by the OpenCode agent's model provider (HTTP ${status}).`,
        status,
      );
    }
    if (status !== undefined) {
      throw new AgentExecError(
        "http",
        `The OpenCode agent failed to complete the job (HTTP ${status}).`,
        status,
      );
    }
    throw new AgentExecError(
      "bad-response",
      "The OpenCode agent reported an error.",
    );
  }

  const messageTexts: string[] = [];
  for (const assistant of assistants) {
    const content = assistant.content;
    if (!Array.isArray(content)) continue;
    const parts: string[] = [];
    for (const part of content) {
      const rec = asRecord(part);
      if (rec?.type === "text" && typeof rec.text === "string") {
        parts.push(rec.text);
      }
    }
    const joined = parts.join("");
    if (joined.trim()) messageTexts.push(joined);
  }
  const text = messageTexts.join("\n\n");
  if (!text.trim()) {
    throw new AgentExecError("empty", "The agent returned an empty answer.");
  }
  return text;
}

async function runV2(
  base: string,
  sessions: SessionStore,
  key: string,
  prompt: string,
  modelRef: V2ModelRef | null,
  authHeaders: Record<string, string>,
  deps: RunOpenCodeJobDeps,
  remaining: () => number,
  pollIntervalMs: number,
  sleep: (ms: number) => Promise<void>,
  /** Told which session the prompt goes to, so that it can be interrupted. */
  onSession: (sessionId: string) => void,
): Promise<string> {
  let cached = sessions.get(key);
  if (cached && cached.baseUrl === base && cached.version === "v2") {
    if (cached.sessionId && modelRef) {
      const status = await switchV2Model(
        base,
        cached.sessionId,
        modelRef,
        authHeaders,
        deps,
        remaining,
      );
      if (status === 404) {
        sessions.delete(key);
        cached = undefined;
      }
    }
  } else {
    cached = undefined;
  }

  let sessionId = cached?.sessionId ?? "";
  if (!sessionId) {
    sessionId = await createSession(
      base,
      "v2",
      authHeaders,
      modelRef,
      deps,
      remaining,
    );
    sessions.set(key, { baseUrl: base, version: "v2", sessionId });
  }

  let promptResult: {
    userId: string;
    userCreated: number;
  } | null = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    onSession(sessionId);
    const res = await agentRequest(
      {
        url: `${base}/api/session/${encodeURIComponent(sessionId)}/prompt`,
        method: "POST",
        headers: { "content-type": "application/json", ...authHeaders },
        body: JSON.stringify({ text: prompt }),
        timeoutMs: requestTimeout(remaining()),
      },
      deps,
    );
    if (res.status === 401 || res.status === 403) throw authError(res.status);
    if (res.status === 404 && attempt === 0) {
      // Stale cached session (server restarted or deleted it): recreate once.
      sessions.delete(key);
      sessionId = await createSession(
        base,
        "v2",
        authHeaders,
        modelRef,
        deps,
        remaining,
      );
      sessions.set(key, { baseUrl: base, version: "v2", sessionId });
      continue;
    }
    if (res.status === 404) {
      throw new AgentExecError(
        "http",
        "The OpenCode session wasn't found.",
        404,
      );
    }
    if (res.status < 200 || res.status >= 300) throw httpError(res.status);
    const parsed = asRecord(parseJson(res.bodyText));
    const data = asRecord(parsed?.data);
    if (!data) {
      throw new AgentExecError(
        "bad-response",
        "The OpenCode server returned an unreadable response.",
      );
    }
    const userId = typeof data.id === "string" ? data.id : "";
    const time = asRecord(data.time);
    const userCreated =
      typeof time?.created === "number" ? time.created : Date.now();
    promptResult = { userId, userCreated };
    break;
  }
  if (!promptResult) {
    throw new AgentExecError(
      "bad-response",
      "The OpenCode server returned an unreadable response.",
    );
  }

  const { userId, userCreated } = promptResult;
  const messageUrl = `${base}/api/session/${encodeURIComponent(sessionId)}/message?order=desc&limit=${OPENCODE_MESSAGES_LIMIT}`;
  const permissionUrl = `${base}/api/session/${encodeURIComponent(sessionId)}/permission`;

  for (;;) {
    if (remaining() <= 0) {
      await interruptSession(base, "v2", sessionId, authHeaders, deps);
      throw new AgentExecError("timeout", "The agent didn't answer in time.");
    }

    const permRes = await agentRequest(
      {
        url: permissionUrl,
        method: "GET",
        headers: authHeaders,
        timeoutMs: requestTimeout(remaining()),
      },
      deps,
    );
    if (permRes.status === 401 || permRes.status === 403) {
      throw authError(permRes.status);
    }
    if (permRes.status >= 200 && permRes.status < 300) {
      const parsedPerm = asRecord(parseJson(permRes.bodyText));
      const pending = parsedPerm && Array.isArray(parsedPerm.data)
        ? parsedPerm.data
        : [];
      if (pending.length > 0) {
        await interruptSession(base, "v2", sessionId, authHeaders, deps);
        throw new AgentExecError(
          "permission",
          "The OpenCode server asked for permission before it could run this job. Approve it in OpenCode and try again.",
        );
      }
    }

    const msgRes = await agentRequest(
      {
        url: messageUrl,
        method: "GET",
        headers: authHeaders,
        timeoutMs: requestTimeout(remaining()),
      },
      deps,
    );
    if (msgRes.status === 401 || msgRes.status === 403) {
      throw authError(msgRes.status);
    }
    if (msgRes.status === 404) {
      sessions.delete(key);
      throw new AgentExecError(
        "http",
        "The OpenCode session disappeared before the job finished.",
        404,
      );
    }
    if (msgRes.status < 200 || msgRes.status >= 300) {
      throw httpError(msgRes.status);
    }
    const parsedMsgs = asRecord(parseJson(msgRes.bodyText));
    if (!parsedMsgs || !Array.isArray(parsedMsgs.data)) {
      throw new AgentExecError(
        "bad-response",
        "The OpenCode server returned an unreadable response.",
      );
    }
    const list: Array<Record<string, unknown>> = [];
    for (const item of parsedMsgs.data) {
      const rec = asRecord(item);
      if (rec) list.push(rec);
    }
    const userIndex = userId
      ? list.findIndex((m) => m.id === userId)
      : -1;
    let newer: Array<Record<string, unknown>>;
    if (userIndex >= 0) {
      newer = list.slice(0, userIndex);
    } else {
      newer = list.filter((m) => {
        if (userId && m.id === userId) return false;
        const t = asRecord(m.time);
        return typeof t?.created === "number" && t.created >= userCreated;
      });
    }
    if (newer.some((m) => m.type === "idle")) {
      return v2ResultFromMessages(newer);
    }
    await sleep(pollIntervalMs);
  }
}

function v1TextFrom(value: unknown): string | null {
  const rec = asRecord(value);
  if (!rec) return null;
  const inner = asRecord(rec.data) ?? rec;
  if (Array.isArray(rec.data)) {
    // A message array response: take the last assistant-looking entry.
    for (let i = rec.data.length - 1; i >= 0; i -= 1) {
      const text = v1TextFrom(rec.data[i]);
      if (text !== null) return text;
    }
    return null;
  }
  if (Array.isArray(inner.parts)) {
    const parts: string[] = [];
    for (const part of inner.parts) {
      const prec = asRecord(part);
      if (prec?.type === "text" && typeof prec.text === "string") {
        parts.push(prec.text);
      }
    }
    return parts.join("");
  }
  if (Array.isArray(inner.content)) {
    const parts: string[] = [];
    for (const part of inner.content) {
      const prec = asRecord(part);
      if (prec?.type === "text" && typeof prec.text === "string") {
        parts.push(prec.text);
      }
    }
    return parts.join("");
  }
  if (typeof inner.text === "string") return inner.text;
  return null;
}

async function runV1(
  base: string,
  sessions: SessionStore,
  key: string,
  prompt: string,
  modelRef: V1ModelRef | null,
  authHeaders: Record<string, string>,
  deps: RunOpenCodeJobDeps,
  remaining: () => number,
  /** Told which session the prompt goes to, so that it can be interrupted. */
  onSession: (sessionId: string) => void,
): Promise<string> {
  let cached = sessions.get(key);
  if (!cached || cached.baseUrl !== base || cached.version !== "v1") {
    cached = undefined;
  }
  let sessionId = cached?.sessionId ?? "";
  if (!sessionId) {
    sessionId = await createSession(
      base,
      "v1",
      authHeaders,
      null,
      deps,
      remaining,
    );
    sessions.set(key, { baseUrl: base, version: "v1", sessionId });
  }

  const payload: Record<string, unknown> = {
    parts: [{ type: "text", text: prompt }],
  };
  if (modelRef) payload.model = modelRef;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    onSession(sessionId);
    const res = await agentRequest(
      {
        url: `${base}/session/${encodeURIComponent(sessionId)}/message`,
        method: "POST",
        headers: { "content-type": "application/json", ...authHeaders },
        body: JSON.stringify(payload),
        timeoutMs: Math.max(100, remaining()),
      },
      deps,
    );
    if (res.status === 401 || res.status === 403) throw authError(res.status);
    if (res.status === 404 && attempt === 0) {
      sessions.delete(key);
      sessionId = await createSession(
        base,
        "v1",
        authHeaders,
        null,
        deps,
        remaining,
      );
      sessions.set(key, { baseUrl: base, version: "v1", sessionId });
      continue;
    }
    if (res.status === 404) {
      throw new AgentExecError(
        "http",
        "The OpenCode session wasn't found.",
        404,
      );
    }
    if (res.status < 200 || res.status >= 300) throw httpError(res.status);
    const parsed = parseJson(res.bodyText);
    if (parsed === undefined) {
      throw new AgentExecError(
        "bad-response",
        "The OpenCode server returned an unreadable response.",
      );
    }
    const text = v1TextFrom(parsed);
    if (text === null) {
      throw new AgentExecError(
        "bad-response",
        "The OpenCode server returned an unreadable response.",
      );
    }
    if (!text.trim()) {
      throw new AgentExecError("empty", "The agent returned an empty answer.");
    }
    return text;
  }
  throw new AgentExecError(
    "bad-response",
    "The OpenCode server returned an unreadable response.",
  );
}

export async function runOpenCodeJob(
  input: RunOpenCodeJobInput,
  deps: RunOpenCodeJobDeps = {},
): Promise<string> {
  const base = baseOf(input.baseUrl);
  const authHeaders = openCodeAuthHeaders(input.secret, input.username);
  const timeoutMs = deps.timeoutMs ?? OPENCODE_EXEC_TIMEOUT_MS;
  const now = deps.now ?? (() => Date.now());
  const startedAt = now();
  const remaining = () => timeoutMs - (now() - startedAt);
  const pollIntervalMs = deps.pollIntervalMs ?? OPENCODE_POLL_INTERVAL_MS;
  const sleep =
    deps.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const key = input.connectionId || base;
  const sessions: SessionStore =
    input.provenance === "local" ? localSessions : new Map();
  const model = input.model?.trim() ?? "";

  let cached = sessions.get(key);
  if (!cached || cached.baseUrl !== base) {
    const version = await detectVersion(base, authHeaders, deps, remaining);
    cached = { baseUrl: base, version, sessionId: "" };
    sessions.set(key, cached);
  }
  const version = cached.version;

  // Ended by the owner: stop the turn on the server too.
  let sessionId = "";
  const onSession = (id: string) => {
    sessionId = id;
  };
  const interrupt = () => {
    if (sessionId) {
      void interruptSession(base, version, sessionId, authHeaders, deps);
    }
  };
  deps.signal?.addEventListener("abort", interrupt, { once: true });
  try {
    if (version === "v2") {
      const modelRef = model
        ? await resolveV2ModelRef(base, model, authHeaders, deps, remaining)
        : null;
      return await runV2(
        base,
        sessions,
        key,
        input.prompt,
        modelRef,
        authHeaders,
        deps,
        remaining,
        pollIntervalMs,
        sleep,
        onSession,
      );
    }
    const modelRef = model
      ? await resolveV1ModelRef(base, model, authHeaders, deps, remaining)
      : null;
    return await runV1(
      base,
      sessions,
      key,
      input.prompt,
      modelRef,
      authHeaders,
      deps,
      remaining,
      onSession,
    );
  } finally {
    deps.signal?.removeEventListener("abort", interrupt);
  }
}
