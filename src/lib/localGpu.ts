/**
 * GPU-aware local model coordination (backend-agnostic).
 *
 * Local backends such as Ollama (LLM) and ComfyUI (image) often share one
 * GPU/RAM budget. Before a backend loads/keeps a model, free the other
 * local backends' models so the target can actually fit and stay warm:
 *
 *   ComfyUI request/warm -> unload Ollama models (keep_alive: 0)
 *   Ollama request/warm  -> unload ComfyUI models (/free)
 *
 * Only loopback URLs are treated as "same device"; LAN/remote services are
 * untouched (their GPU is someone else's). Best-effort: failures never
 * block a generation.
 */

import type { ConnectionEntry, NetFetchFn } from "./connections";

export type LocalGpuBackend = "ollama" | "comfyui";

export type LocalGpuDeps = {
  netFetchFn?: NetFetchFn;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
};

const GPU_TIMEOUT_MS = 15_000;

function bridgeNetFetch(): NetFetchFn | undefined {
  try {
    const win = (
      globalThis as unknown as {
        window?: { crewDesktop?: { netFetch?: unknown } };
      }
    ).window;
    const fn = win?.crewDesktop?.netFetch;
    return typeof fn === "function" ? (fn as NetFetchFn) : undefined;
  } catch {
    return undefined;
  }
}

function isLoopbackUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]"
    );
  } catch {
    return false;
  }
}

export function localGpuBackend(
  conn: Pick<ConnectionEntry, "templateId" | "url">,
): LocalGpuBackend | null {
  if (!isLoopbackUrl(conn.url)) return null;
  if (conn.templateId === "ollama") return "ollama";
  if (conn.templateId === "comfyui-image") return "comfyui";
  return null;
}

function normalizedBase(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

async function gpuRequest(
  url: string,
  method: "GET" | "POST",
  body: string | undefined,
  deps: LocalGpuDeps,
): Promise<{ ok: true; status: number; bodyText: string } | { ok: false }> {
  const timeoutMs = deps.timeoutMs ?? GPU_TIMEOUT_MS;
  const netFetchFn =
    deps.netFetchFn ?? (!deps.fetchFn ? bridgeNetFetch() : undefined);
  if (netFetchFn) {
    try {
      const res = await netFetchFn({
        url,
        method,
        ...(body !== undefined
          ? { headers: { "content-type": "application/json" }, body }
          : {}),
        timeoutMs,
      });
      return {
        ok: true,
        status: res.status,
        bodyText: typeof res.bodyText === "string" ? res.bodyText : "",
      };
    } catch {
      return { ok: false };
    }
  }
  const fetchFn = deps.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method,
      ...(body !== undefined
        ? { headers: { "content-type": "application/json" }, body }
        : {}),
      credentials: "omit",
      signal: controller.signal,
    });
    let bodyText = "";
    try {
      bodyText = await res.text();
    } catch {
      bodyText = "";
    }
    return { ok: true, status: res.status, bodyText };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

/** Unload every model currently loaded on loopback Ollama endpoints. */
export async function freeOllamaModels(
  connections: ConnectionEntry[],
  deps: LocalGpuDeps = {},
): Promise<string[]> {
  const bases = new Set<string>();
  for (const c of connections ?? []) {
    if (localGpuBackend(c) === "ollama") bases.add(normalizedBase(c.url));
  }
  const freed: string[] = [];
  for (const base of bases) {
    const ps = await gpuRequest(`${base}/api/ps`, "GET", undefined, deps);
    if (!ps.ok || ps.status < 200 || ps.status >= 300) continue;
    let models: string[] = [];
    try {
      const parsed = JSON.parse(ps.bodyText) as { models?: unknown };
      if (Array.isArray(parsed?.models)) {
        models = parsed.models
          .map((m) => {
            if (!m || typeof m !== "object") return "";
            const rec = m as { name?: unknown; model?: unknown };
            if (typeof rec.name === "string" && rec.name.trim()) {
              return rec.name.trim();
            }
            return typeof rec.model === "string" ? rec.model.trim() : "";
          })
          .filter((name): name is string => Boolean(name));
      }
    } catch {
      // ignore bad body
    }
    for (const model of models) {
      const res = await gpuRequest(
        `${base}/api/generate`,
        "POST",
        JSON.stringify({ model, prompt: "", stream: false, keep_alive: 0 }),
        deps,
      );
      if (res.ok && res.status >= 200 && res.status < 300) {
        freed.push(`${base}|${model}`);
      }
    }
  }
  return freed;
}

/** Ask loopback ComfyUI servers to unload models and free memory. */
export async function freeComfyModels(
  connections: ConnectionEntry[],
  deps: LocalGpuDeps = {},
): Promise<string[]> {
  const bases = new Set<string>();
  for (const c of connections ?? []) {
    if (localGpuBackend(c) === "comfyui") bases.add(normalizedBase(c.url));
  }
  const freed: string[] = [];
  for (const base of bases) {
    const res = await gpuRequest(
      `${base}/free`,
      "POST",
      JSON.stringify({ unload_models: true, free_memory: true }),
      deps,
    );
    if (res.ok && res.status >= 200 && res.status < 300) freed.push(base);
  }
  return freed;
}

/**
 * Free other local GPU backends' models before using `target`.
 * Returns the evicted model identifiers / endpoints (best-effort).
 */
export async function prepareLocalGpuFor(
  target: Pick<ConnectionEntry, "templateId" | "url">,
  connections: ConnectionEntry[],
  deps: LocalGpuDeps = {},
): Promise<string[]> {
  const backend = localGpuBackend(target);
  if (backend === "comfyui") return freeOllamaModels(connections, deps);
  if (backend === "ollama") return freeComfyModels(connections, deps);
  return [];
}
