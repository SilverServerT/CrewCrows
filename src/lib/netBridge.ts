// The desktop's request function (electron "net:fetch"), shared by everything
// in the renderer that talks to a service.

/** Args for the main-process fetch proxy (electron "net:fetch"). */
export type NetFetchArgs = {
  /** Lets `netFetchCancel` drop this request. */
  requestId?: string;
  url: string;
  method: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  /** "base64" returns binary bodies as bodyBase64 (ComfyUI image view). */
  responseType?: "text" | "base64";
};

export type NetFetchResult = {
  status: number;
  bodyText: string;
  /** Base64-encoded body when responseType === "base64". */
  bodyBase64?: string;
  truncated?: boolean;
  /** Safe response-header subset from the main-process proxy. */
  headers?: Record<string, string>;
};

export type NetFetchFn = (args: NetFetchArgs) => Promise<NetFetchResult>;

/** The main process sends the request, so CORS does not apply. Undefined in a browser. */
export function bridgeNetFetch(): NetFetchFn | undefined {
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

/** A request that ran out of time or was stopped. */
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
