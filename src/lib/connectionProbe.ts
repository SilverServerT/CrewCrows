import type { ConnectionEntry } from "./connections";
import {
  connectionAuthHeaders,
  templateById,
  type ConnectionTemplate,
} from "./connectionTemplates";
import {
  mcpHandshake,
  type StdioToolsFn,
} from "./mcp";
import {
  classifyModelFree,
  type ModelFreeClass,
  type ModelOption,
} from "./modelPrefs";
import {
  bridgeNetFetch,
  isAbortError,
  type NetFetchFn,
} from "./netBridge";

// ---------------------------------------------------------------------------
// Manual probe + model fetch: only ever run from an explicit Test /
// Fetch-models click in Settings. With no template/secret this is the
// original plain GET {url} (credentials:"omit", 6s timeout). With a
// template it probes base+template.probe.path with the template's auth
// headers (secret supplied by the caller at click time from
// connectionSecrets — never stored on the entry, never exported).
// Reachability only — any HTTP status means the endpoint answered;
// callers render the status honestly via probeSummary. Never called
// on load, never polled, never in exports.
//
// Transport: when no fetchFn/netFetchFn is injected and the desktop
// bridge (`window.crewDesktop.netFetch`, electron/main.cjs "net:fetch")
// exists, requests go through the main process — CORS-proof, unlike a
// renderer fetch against LAN servers. Browser/dev builds fall back
// to a direct renderer fetch.
// ---------------------------------------------------------------------------

export type ConnectionProbe =
  | {
      reachable: true;
      status: number;
      latencyMs: number;
      /** Optional honest detail (e.g. MCP handshake/protocol failure text). */
      detail?: string;
    }
  | {
      reachable: false;
      reason: "timeout" | "network";
      latencyMs: number;
      /** Optional plain-language detail overriding the generic reason text. */
      detail?: string;
    };

export type ProbeConnectionDeps = {
  fetchFn?: typeof fetch;
  /** Main-process proxy transport (tests inject a fake). */
  netFetchFn?: NetFetchFn;
  now?: () => number;
  timeoutMs?: number;
  /** Secret for this call only (from connectionSecrets at click time). */
  secret?: string;
  /** Basic username override (defaults per template, e.g. "opencode"). */
  username?: string;
  /** Resolved template; defaults to templateById(entry.templateId). */
  template?: ConnectionTemplate | null;
  /** Stdio desktop IPC override (tests inject a fake). */
  stdioToolsFn?: StdioToolsFn;
};

export const PROBE_TIMEOUT_MS = 6000;
export const FETCH_MODELS_TIMEOUT_MS = 15000;

/**
 * Join a base URL with a template path, de-duplicating the overlap:
 * base ".../v1" + path "/v1/models" → ".../v1/models"; base origin
 * only + "/v1/models" → origin + "/v1/models". An empty path returns
 * the base unchanged (MCP endpoints are probed as-is).
 */
export function joinUrlPath(baseUrl: string, path: string): string {
  if (!path) return baseUrl;
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return `${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
  }
  const probePath = path.startsWith("/") ? path : `/${path}`;
  const baseSegs = base.pathname.split("/").filter(Boolean);
  const probeSegs = probePath.split("/").filter(Boolean);
  let overlap = 0;
  const maxOverlap = Math.min(baseSegs.length, probeSegs.length);
  for (let k = maxOverlap; k > 0; k -= 1) {
    const suffix = baseSegs.slice(baseSegs.length - k);
    const prefix = probeSegs.slice(0, k);
    if (suffix.every((seg, i) => seg === prefix[i])) {
      overlap = k;
      break;
    }
  }
  const merged = [
    ...baseSegs.slice(0, baseSegs.length - overlap),
    ...probeSegs,
  ];
  return `${base.origin}/${merged.join("/")}${base.search}`;
}

function resolveTemplate(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps,
): ConnectionTemplate | null {
  if (deps.template !== undefined) return deps.template;
  return templateById(entry.templateId);
}

type RawResponse = { status: number; bodyText: string };

async function timedRequest(
  url: string,
  method: "GET" | "POST",
  headers: Record<string, string> | undefined,
  body: string | undefined,
  timeoutMs: number,
  deps: ProbeConnectionDeps,
): Promise<RawResponse> {
  const netFetchFn = deps.netFetchFn ?? (!deps.fetchFn ? bridgeNetFetch() : undefined);
  if (netFetchFn) {
    // The proxy enforces its own cap; race our probe timeout on top
    // so a hung main-process call still reads as a timeout here.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        netFetchFn({
          url,
          method,
          ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
          ...(body !== undefined ? { body } : {}),
          timeoutMs,
        }).then((res) => ({
          status: res.status,
          bodyText: typeof res.bodyText === "string" ? res.bodyText : "",
        })),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new DOMException("aborted", "AbortError")),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  const fetchFn = deps.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method,
      ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
      ...(body !== undefined ? { body } : {}),
      credentials: "omit",
      signal: controller.signal,
    });
    let bodyText = "";
    if (typeof res.text === "function") {
      try {
        bodyText = await res.text();
      } catch {
        bodyText = "";
      }
    }
    return { status: res.status, bodyText };
  } finally {
    clearTimeout(timer);
  }
}

function isMcpTemplate(template: ConnectionTemplate | null): boolean {
  return Boolean(template && (template.exec === "mcp" || template.kind === "mcp"));
}

export async function probeConnection(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps = {},
): Promise<ConnectionProbe> {
  const now = deps.now ?? (() => Date.now());
  const template = resolveTemplate(entry, deps);
  if (isMcpTemplate(template)) {
    const started = now();
    const result = await mcpHandshake(
      { url: entry.url, templateId: entry.templateId },
      {
        netFetchFn: deps.netFetchFn,
        fetchFn: deps.fetchFn,
        timeoutMs: deps.timeoutMs,
        secret: deps.secret,
        username: deps.username,
        template: template ?? undefined,
        stdioToolsFn: deps.stdioToolsFn,
      },
    );
    const latencyMs = Math.max(0, Math.round(now() - started));
    if (result.ok) {
      return { reachable: true, status: 200, latencyMs };
    }
    if (result.kind === "auth") {
      return {
        reachable: true,
        status: result.status ?? 401,
        latencyMs,
      };
    }
    if (result.kind === "http" || (result.status !== undefined && result.status >= 400)) {
      return {
        reachable: true,
        status: result.status ?? 404,
        latencyMs,
        ...(result.error ? { detail: result.error } : {}),
      };
    }
    if (result.kind === "timeout") {
      return {
        reachable: false,
        reason: "timeout",
        latencyMs,
        ...(result.error ? { detail: result.error } : {}),
      };
    }
    return {
      reachable: false,
      reason: "network",
      latencyMs,
      ...(result.error ? { detail: result.error } : {}),
    };
  }
  const timeoutMs = deps.timeoutMs ?? PROBE_TIMEOUT_MS;
  const started = now();
  let url = entry.url;
  let method: "GET" | "POST" = "GET";
  let headers: Record<string, string> | undefined;
  if (template && template.id !== "custom") {
    url = joinUrlPath(entry.url, template.probe.path);
    method = template.probe.method;
    headers = connectionAuthHeaders(template, deps.secret, deps.username);
    if (method === "POST") {
      headers = {
        ...headers,
        "Content-Type": "application/json",
      };
    }
  }
  try {
    const res = await timedRequest(url, method, headers, undefined, timeoutMs, deps);
    return {
      reachable: true,
      status: res.status,
      latencyMs: Math.max(0, Math.round(now() - started)),
    };
  } catch (err) {
    const latencyMs = Math.max(0, Math.round(now() - started));
    if (isAbortError(err)) {
      return { reachable: false, reason: "timeout", latencyMs };
    }
    return { reachable: false, reason: "network", latencyMs };
  }
}

/** Honest one-line rendering of a probe result (shared by Settings UIs). */
export function probeSummary(probe: ConnectionProbe): string {
  if (!probe.reachable) {
    if (probe.detail) return probe.detail;
    return probe.reason === "timeout"
      ? "No answer within 6s (timed out) — is it running and on this network?"
      : "Couldn't reach — network, DNS, or the server blocked the request (CORS). For a LAN server, enable CORS on it or use the desktop app.";
  }
  if (probe.status === 401 || probe.status === 403) {
    return `Reachable — auth rejected (HTTP ${probe.status}). Check the credential.`;
  }
  if (probe.status === 404) {
    return (
      probe.detail ??
      "Reachable — nothing answered at that path (HTTP 404). Check the URL (wrong port or path?)."
    );
  }
  if (probe.status === 405) {
    return "Reachable — endpoint answered HTTP 405 (method not allowed for that path). Check the URL/path.";
  }
  if (probe.status === 400) {
    return "Reachable — endpoint answered HTTP 400. That usually means auth was rejected (some providers, e.g. Cloudflare, report auth as 400) or the request shape is off.";
  }
  if (probe.detail) return probe.detail;
  return `Reachable · HTTP ${probe.status} · ${probe.latencyMs}ms`;
}

export type FetchModelsResult =
  | { ok: true; models: string[] }
  | { ok: false; error: string };

const FETCH_MODELS_CAP = 500;

export function parseModelList(bodyText: string): string[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return null;
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (value: unknown) => {
    if (typeof value !== "string") return;
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  // Top-level array: GitHub Models /catalog/models and similar catalogs
  // return [{ id }] or [{ name }] (bare strings tolerated too).
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (typeof item === "string") {
        push(item);
      } else if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        push(typeof rec.id === "string" && rec.id.trim() ? rec.id : rec.name);
      }
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  // Ollama native: { models: [{ name, ... }] }
  if (Array.isArray(obj.models)) {
    for (const item of obj.models) {
      if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        push(typeof rec.name === "string" && rec.name.trim() ? rec.name : rec.id);
      } else if (typeof item === "string") {
        push(item);
      }
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  // Cloudflare Workers AI model search: { result: [{ name, id, ... }] }
  // (prefer `name`, e.g. "@cf/meta/llama-3.1-8b-instruct").
  if (Array.isArray(obj.result)) {
    for (const item of obj.result) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      push(typeof rec.name === "string" && rec.name.trim() ? rec.name : rec.id);
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  // OpenAI-compat / Anthropic: { data: [{ id }] }; OpenCode v2 items
  // carry { providerID, id } — surface "providerID/id".
  if (Array.isArray(obj.data)) {
    for (const item of obj.data) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const provider =
        typeof rec.providerID === "string" ? rec.providerID.trim() : "";
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      if (provider && id) push(`${provider}/${id}`);
      else push(rec.id);
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  // ElevenLabs voices: { voices: [{ voice_id, name, ... }] } — the
  // Model field stores the voice_id used by /v1/text-to-speech.
  if (Array.isArray(obj.voices)) {
    for (const item of obj.voices) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      push(
        typeof rec.voice_id === "string" && rec.voice_id.trim()
          ? rec.voice_id
          : rec.id,
      );
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  // Some catalogs wrap the array as { models: [{ id }] } (already
  // handled above) or { items: [...] }; keep the shape strict otherwise.
  return null;
}

/**
 * Fetch the model list for a template (Ollama `/api/tags`, OpenAI-compat
 * / Anthropic `/v1/models`). Errors are classified honestly by prefix:
 * `auth rejected …`, `timeout …`, `network …`, `bad shape …`.
 */
function pricingFreeClass(rec: Record<string, unknown>): ModelFreeClass | null {
  const pricing = rec.pricing;
  if (!pricing || typeof pricing !== "object" || Array.isArray(pricing)) {
    return null;
  }
  let sawNumber = false;
  for (const value of Object.values(pricing as Record<string, unknown>)) {
    if (typeof value !== "number" && typeof value !== "string") continue;
    const n = Number(value);
    if (!Number.isFinite(n)) continue;
    sawNumber = true;
    if (n !== 0) return "paid";
  }
  return sawNumber ? "free" : null;
}

/**
 * Like parseModelList but returns {id, free} options. OpenRouter-style
 * pricing objects mark zero-cost models free; otherwise provider
 * template heuristics classify the model.
 */
export function parseModelOptions(
  bodyText: string,
  templateId?: string | null,
): ModelOption[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return null;
  }
  const out: ModelOption[] = [];
  const seen = new Set<string>();
  const push = (
    rawId: unknown,
    rec?: Record<string, unknown>,
    rawLabel?: unknown,
  ) => {
    if (typeof rawId !== "string") return;
    const id = rawId.trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    const priced = rec ? pricingFreeClass(rec) : null;
    const label =
      typeof rawLabel === "string" && rawLabel.trim()
        ? rawLabel.trim()
        : undefined;
    out.push({
      id,
      free: priced ?? classifyModelFree(id, templateId),
      ...(label ? { label } : {}),
    });
  };
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (typeof item === "string") {
        push(item);
      } else if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        push(
          typeof rec.id === "string" && rec.id.trim() ? rec.id : rec.name,
          rec,
        );
      }
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  // ElevenLabs voices: { voices: [{ voice_id, name, ... }] }.
  if (Array.isArray(obj.voices)) {
    for (const item of obj.voices) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      push(
        typeof rec.voice_id === "string" && rec.voice_id.trim()
          ? rec.voice_id
          : rec.id,
        rec,
        rec.name,
      );
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  if (Array.isArray(obj.models)) {
    for (const item of obj.models) {
      if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        push(
          typeof rec.name === "string" && rec.name.trim() ? rec.name : rec.id,
          rec,
        );
      } else if (typeof item === "string") {
        push(item);
      }
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  if (Array.isArray(obj.result)) {
    for (const item of obj.result) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      push(
        typeof rec.name === "string" && rec.name.trim() ? rec.name : rec.id,
        rec,
      );
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  if (Array.isArray(obj.data)) {
    for (const item of obj.data) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const provider =
        typeof rec.providerID === "string" ? rec.providerID.trim() : "";
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      if (provider && id) push(`${provider}/${id}`, rec);
      else push(rec.id, rec);
    }
    return out.slice(0, FETCH_MODELS_CAP);
  }
  return null;
}

export type FetchModelOptionsResult =
  | { ok: true; models: ModelOption[] }
  | { ok: false; error: string };

/**
 * Fetch the model list for a template (Ollama /api/tags, OpenAI-compat,
 * Anthropic, Cloudflare model search, OpenRouter pricing). Each option
 * carries a free/paid/unknown classification.
 */
export async function fetchModelOptions(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps & { modelsPath?: string } = {},
): Promise<FetchModelOptionsResult> {
  const template = resolveTemplate(entry, deps);
  const modelsPath = deps.modelsPath ?? template?.modelsPath;
  if (!modelsPath) {
    return {
      ok: false,
      error: "bad shape: this provider doesn't publish a model list — type the model name.",
    };
  }
  const url = joinUrlPath(entry.url, modelsPath);
  const headers = template
    ? connectionAuthHeaders(template, deps.secret, deps.username)
    : undefined;
  const timeoutMs = deps.timeoutMs ?? FETCH_MODELS_TIMEOUT_MS;
  let res: RawResponse;
  try {
    res = await timedRequest(url, "GET", headers, undefined, timeoutMs, deps);
  } catch (err) {
    if (isAbortError(err)) {
      return { ok: false, error: "timeout — no answer within 15s." };
    }
    return {
      ok: false,
      error: "network — couldn't reach the server (DNS, connection, or CORS).",
    };
  }
  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      error: `auth rejected (HTTP ${res.status}) — check the credential.`,
    };
  }
  if (res.status < 200 || res.status >= 300) {
    return { ok: false, error: `server answered HTTP ${res.status}.` };
  }
  const models = parseModelOptions(res.bodyText, template?.id ?? null);
  if (!models) {
    return {
      ok: false,
      error: "bad shape — couldn't read a model list from that response.",
    };
  }
  return { ok: true, models };
}

/**
 * Fetch just model ids for a template. Errors are classified honestly by
 * prefix: `auth rejected …`, `timeout …`, `network …`, `bad shape …`.
 */
export async function fetchModels(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps & { modelsPath?: string } = {},
): Promise<FetchModelsResult> {
  const result = await fetchModelOptions(entry, deps);
  if (!result.ok) return result;
  return { ok: true, models: result.models.map((m) => m.id) };
}

export type VoiceOption = { id: string; name: string };
export type FetchVoicesResult =
  | { ok: true; voices: VoiceOption[] }
  | { ok: false; error: string };

/**
 * Fetch provider "voice" choices (ElevenLabs `/v1/voices`) with display
 * names. The stored Model field still holds the voice id.
 */
export async function fetchVoiceOptions(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps & { modelsPath?: string } = {},
): Promise<FetchVoicesResult> {
  const result = await fetchModelOptions(entry, deps);
  if (!result.ok) return result;
  return {
    ok: true,
    voices: result.models.map((m) => ({
      id: m.id,
      name: m.label ?? m.id,
    })),
  };
}

export type OllamaModelInfo = {
  id: string;
  capabilities: string[];
};

export type FetchOllamaModelInfoResult =
  | { ok: true; models: OllamaModelInfo[] }
  | { ok: false; error: string };

/** Parse Ollama `/api/tags` including each model's capabilities (vision, …). */
export function parseOllamaModelInfo(
  bodyText: string,
): OllamaModelInfo[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const models = (parsed as { models?: unknown }).models;
  if (!Array.isArray(models)) return null;
  const out: OllamaModelInfo[] = [];
  const seen = new Set<string>();
  for (const item of models) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id =
      typeof rec.name === "string" && rec.name.trim()
        ? rec.name.trim()
        : typeof rec.model === "string" && rec.model.trim()
          ? rec.model.trim()
          : "";
    if (!id || seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    const rawCaps = rec.capabilities;
    const capabilities = Array.isArray(rawCaps)
      ? rawCaps
          .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
          .map((c) => c.trim().toLowerCase())
      : [];
    out.push({ id, capabilities });
    if (out.length >= FETCH_MODELS_CAP) break;
  }
  return out;
}

/** Fetch Ollama `/api/tags` with capabilities (vision etc.) for the picker. */
export async function fetchOllamaModelInfo(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  deps: ProbeConnectionDeps & { modelsPath?: string } = {},
): Promise<FetchOllamaModelInfoResult> {
  const template = resolveTemplate(entry, deps);
  const modelsPath = deps.modelsPath ?? template?.modelsPath ?? "/api/tags";
  const url = joinUrlPath(entry.url, modelsPath);
  const headers = template
    ? connectionAuthHeaders(template, deps.secret, deps.username)
    : undefined;
  const timeoutMs = deps.timeoutMs ?? FETCH_MODELS_TIMEOUT_MS;
  let res: RawResponse;
  try {
    res = await timedRequest(url, "GET", headers, undefined, timeoutMs, deps);
  } catch (err) {
    if (isAbortError(err)) {
      return { ok: false, error: "timeout — no answer within 15s." };
    }
    return {
      ok: false,
      error: "network — couldn't reach the server (DNS, connection, or CORS).",
    };
  }
  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      error: `auth rejected (HTTP ${res.status}) — check the credential.`,
    };
  }
  if (res.status < 200 || res.status >= 300) {
    return { ok: false, error: `server answered HTTP ${res.status}.` };
  }
  const models = parseOllamaModelInfo(res.bodyText);
  if (!models) {
    return {
      ok: false,
      error: "bad shape — couldn't read a model list from that response.",
    };
  }
  return { ok: true, models };
}

export const OLLAMA_LOAD_TIMEOUT_MS = 180_000;

export type WarmOllamaResult = { ok: true } | { ok: false; error: string };

/**
 * Load an Ollama model into memory (POST /api/generate with an empty
 * prompt + keep_alive) so the next chat reply doesn't hit a cold start.
 */
export async function warmOllamaModel(
  entry: Pick<ConnectionEntry, "url" | "templateId">,
  model: string,
  deps: ProbeConnectionDeps = {},
): Promise<WarmOllamaResult> {
  const name = (model ?? "").trim();
  if (!name) return { ok: false, error: "No model selected." };
  const url = joinUrlPath(entry.url, "/api/generate");
  const timeoutMs = deps.timeoutMs ?? OLLAMA_LOAD_TIMEOUT_MS;
  let res: RawResponse;
  try {
    res = await timedRequest(
      url,
      "POST",
      { "content-type": "application/json" },
      JSON.stringify({
        model: name,
        prompt: "",
        stream: false,
        keep_alive: "10m",
      }),
      timeoutMs,
      deps,
    );
  } catch (err) {
    if (isAbortError(err)) {
      return { ok: false, error: "timeout — model still loading." };
    }
    return { ok: false, error: "network — couldn't reach Ollama." };
  }
  if (res.status < 200 || res.status >= 300) {
    let detail = "";
    try {
      const parsed = JSON.parse(res.bodyText) as { error?: unknown };
      if (typeof parsed.error === "string") detail = parsed.error.trim();
    } catch {
      // ignore non-JSON body
    }
    return {
      ok: false,
      error: detail
        ? `Ollama: ${detail.slice(0, 200)}`
        : `Ollama answered HTTP ${res.status}.`,
    };
  }
  return { ok: true };
}
