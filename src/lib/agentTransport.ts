import { AgentExecError } from "./agentExec";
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
  const netFetchFn =
    deps.netFetchFn ?? (!deps.fetchFn ? bridgeNetFetch() : undefined);
  if (netFetchFn) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const args: NetFetchArgs = {
        url: req.url,
        method: req.method,
        ...(req.headers && Object.keys(req.headers).length > 0
          ? { headers: req.headers }
          : {}),
        ...(req.body !== undefined ? { body: req.body } : {}),
        timeoutMs: req.timeoutMs,
      };
      const res: NetFetchResult = await Promise.race([
        netFetchFn(args),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new DOMException("aborted", "AbortError")),
            req.timeoutMs,
          );
        }),
      ]);
      return {
        status: res.status,
        bodyText: typeof res.bodyText === "string" ? res.bodyText : "",
      };
    } catch (err) {
      if (isAbortError(err)) {
        throw new AgentExecError("timeout", "The agent didn't answer in time.");
      }
      throw new AgentExecError(
        "network",
        "Couldn't reach the agent endpoint on this device.",
      );
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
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
    return { status: res.status, bodyText };
  } catch (err) {
    if (isAbortError(err)) {
      throw new AgentExecError("timeout", "The agent didn't answer in time.");
    }
    throw new AgentExecError(
      "network",
      "Couldn't reach the agent endpoint on this device.",
    );
  } finally {
    clearTimeout(timer);
  }
}
