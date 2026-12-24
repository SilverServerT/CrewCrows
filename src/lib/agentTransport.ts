import { abortable } from "./abortable";
import { AgentExecError } from "./agentExec";
import { getDesktop } from "./desktop";
import type { NetFetchArgs, NetFetchFn, NetFetchResult } from "./connections";

/**
 * Shared request transport for shared-agent execution adapters.
 *
 * Uses the Electron main-process fetch proxy (`window.crewDesktop.netFetch`,
 * CORS-proof against LAN servers) when available and no fetchFn is
 * injected; falls back to renderer fetch (browser/dev/tests). Never
 * echoes upstream bodies or credentials — failures map to fixed
 * AgentExecError messages.
 */

export type AgentTransportDeps = {
  fetchFn?: typeof fetch;
  /** Main-process proxy transport (tests inject a fake). */
  netFetchFn?: NetFetchFn;
  timeoutMs?: number;
  /** Aborts the request: it rejects at once with the signal's reason. */
  signal?: AbortSignal;
  /** Cancels a proxied request in main (tests inject a fake). */
  netCancelFn?: (requestId: string) => unknown;
};

export type AgentHttpResponse = {
  status: number;
  bodyText: string;
};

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

/** Best effort: a late answer is ignored whether or not this works. */
function cancelInMain(deps: AgentTransportDeps, requestId: string): void {
  try {
    const cancel =
      deps.netCancelFn ??
      ((id: string) => getDesktop()?.netFetchCancel?.(id));
    void Promise.resolve(cancel(requestId)).catch(() => {});
  } catch {
    // Nothing to cancel with (older shell, tests).
  }
}

export function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "AbortError") return true;
  if (
    typeof err === "object" &&
    err !== null &&
    ((err as { name?: unknown }).name === "AbortError" ||
      (typeof (err as { message?: unknown }).message === "string" &&
        (err as { message: string }).message.includes("net:timeout")))
  ) {
    return true;
  }
  return false;
}

export async function agentRequest(
  req: {
    url: string;
    method: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
    timeoutMs: number;
  },
  deps: AgentTransportDeps = {},
): Promise<AgentHttpResponse> {
  const { signal } = deps;
  signal?.throwIfAborted();
  const netFetchFn =
    deps.netFetchFn ?? (!deps.fetchFn ? bridgeNetFetch() : undefined);
  if (netFetchFn) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Names the request so that main can be told to drop it.
    const requestId = signal ? crypto.randomUUID() : undefined;
    const onAbort = () => cancelInMain(deps, requestId ?? "");
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const args: NetFetchArgs = {
        ...(requestId ? { requestId } : {}),
        url: req.url,
        method: req.method,
        ...(req.headers && Object.keys(req.headers).length > 0
          ? { headers: req.headers }
          : {}),
        ...(req.body !== undefined ? { body: req.body } : {}),
        timeoutMs: req.timeoutMs,
      };
      const request = Promise.race([
        netFetchFn(args),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new DOMException("aborted", "AbortError")),
            req.timeoutMs,
          );
        }),
      ]);
      const res: NetFetchResult = await abortable(request, signal);
      return {
        status: res.status,
        bodyText: typeof res.bodyText === "string" ? res.bodyText : "",
      };
    } catch (err) {
      signal?.throwIfAborted();
      if (isAbortError(err)) {
        throw new AgentExecError("timeout", "The agent didn't answer in time.");
      }
      throw new AgentExecError(
        "network",
        "Couldn't reach the agent endpoint on this device.",
      );
    } finally {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const res = await fetchFn(req.url, {
      method: req.method,
      ...(req.headers && Object.keys(req.headers).length > 0
        ? { headers: req.headers }
        : {}),
      ...(req.body !== undefined ? { body: req.body } : {}),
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
    } else if (typeof res.json === "function") {
      try {
        bodyText = JSON.stringify(await res.json());
      } catch {
        bodyText = "";
      }
    }
    signal?.throwIfAborted();
    return { status: res.status, bodyText };
  } catch (err) {
    signal?.throwIfAborted();
    if (isAbortError(err)) {
      throw new AgentExecError("timeout", "The agent didn't answer in time.");
    }
    throw new AgentExecError(
      "network",
      "Couldn't reach the agent endpoint on this device.",
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}
