const dns = require("node:dns");
const net = require("node:net");
const netHeaders = require("../netHeaders.cjs");
const { isPublicAddress } = require("../pictureLink.cjs");

// CORS-proof fetch proxy for connection probes / model lists: the
// renderer fetch is CORS-bound against LAN servers (LM Studio,
// OpenCode), the main process is not. Explicit-click only (Settings
// Test / Fetch models) — never called on load or by timers. Strict
// validation, fixed coded errors only (never a stack or upstream
// body detail) so nothing sensitive crosses back to the renderer.
const NET_FETCH_MAX_BODY = 256 * 1024;
// 12 MB: base64 image replies (Gemini image generation) exceed 1 MB.
const NET_FETCH_MAX_RESPONSE = 12 * 1024 * 1024;
const NET_FETCH_MAX_HEADERS = 32;
const NET_FETCH_HEADER_NAME = /^[A-Za-z0-9-]+$/;
const NET_FETCH_ID = /^[A-Za-z0-9-]{1,64}$/;

const codedError = (code) => {
  const err = new Error(code);
  err.code = code;
  return err;
};

function cleanRequestHeaders(headers) {
  const cleanHeaders = {};
  if (headers !== undefined) {
    if (!headers || typeof headers !== "object" || Array.isArray(headers)) {
      throw codedError("net:bad-headers");
    }
    const entries = Object.entries(headers);
    if (entries.length > NET_FETCH_MAX_HEADERS) {
      throw codedError("net:bad-headers");
    }
    const forbidden = new Set([
      "host",
      "cookie",
      "connection",
      "content-length",
      "transfer-encoding",
    ]);
    for (const [key, value] of entries) {
      if (
        key.length > 64 ||
        !NET_FETCH_HEADER_NAME.test(key) ||
        forbidden.has(key.toLowerCase()) ||
        typeof value !== "string" ||
        value.length > 512 ||
        /[\r\n]/.test(value)
      ) {
        throw codedError("net:bad-headers");
      }
      cleanHeaders[key] = value;
    }
  }
  return cleanHeaders;
}

function validateRequest(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    throw codedError("net:bad-args");
  }
  const { url, method, headers, body, timeoutMs, requestId } = args;
  if (
    requestId !== undefined &&
    (typeof requestId !== "string" || !NET_FETCH_ID.test(requestId))
  ) {
    throw codedError("net:bad-args");
  }
  const responseType = args.responseType === "base64" ? "base64" : "text";
  if (typeof url !== "string" || !url || url.length > 2048) {
    throw codedError("net:bad-url");
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw codedError("net:bad-url");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw codedError("net:bad-url");
  }
  if (method !== "GET" && method !== "POST") {
    throw codedError("net:bad-method");
  }
  const cleanHeaders = cleanRequestHeaders(headers);
  if (body !== undefined) {
    if (typeof body !== "string" || body.length > NET_FETCH_MAX_BODY) {
      throw codedError("net:body-too-large");
    }
  }
  const timeout =
    Number.isInteger(timeoutMs) && timeoutMs >= 100 && timeoutMs <= 180000
      ? timeoutMs
      : 15000;
  return { parsed, method, cleanHeaders, body, timeout, requestId, responseType };
}

function redirectTarget(location, currentUrl) {
  let nextUrl;
  try {
    nextUrl = new URL(location, currentUrl);
  } catch {
    throw codedError("net:bad-url");
  }
  if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") {
    throw codedError("net:bad-url");
  }
  return nextUrl;
}

/** Rejects as soon as the request is stopped; a lookup can't be. */
function orAborted(promise, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => reject(codedError("net:timeout"));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    promise.then(resolve, reject);
  });
}

/** Whether every address of this host is public; null when it has none. */
async function isPublicHost(url, resolve, signal) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) return isPublicAddress(host);
  try {
    const found = await orAborted(resolve(host), signal);
    return found.length > 0 ? found.every((a) => isPublicAddress(a.address)) : null;
  } catch {
    return null;
  }
}

/**
 * The owner may choose a server at home; a server on the internet may not send
 * Crew there by redirecting.
 */
async function refuseStepInside(from, to, resolve, signal) {
  if (from.origin === to.origin) return;
  if ((await isPublicHost(to, resolve, signal)) !== false) return;
  if (await isPublicHost(from, resolve, signal)) {
    throw codedError("net:redirect-refused");
  }
}

async function fetchFollowingRedirects(request, signal, resolve) {
  const { parsed, method, cleanHeaders, body } = request;
  const { net: electronNet } = require("electron");
  let currentUrl = parsed;
  let currentMethod = method;
  let currentBody = method === "POST" && typeof body === "string" ? body : undefined;
  let currentHeaders = { ...cleanHeaders };
  let res = null;
  for (let hop = 0; hop <= 3; hop += 1) {
    res = await electronNet.fetch(currentUrl.href, {
      method: currentMethod,
      headers: currentHeaders,
      credentials: "omit",
      redirect: "manual",
      ...(currentBody !== undefined ? { body: currentBody } : {}),
      signal,
    });
    if (res.status < 300 || res.status >= 400) break;
    const location = res.headers.get("location");
    if (!location) break;
    if (hop === 3) throw codedError("net:too-many-redirects");
    const nextUrl = redirectTarget(location, currentUrl);
    await refuseStepInside(parsed, nextUrl, resolve, signal);
    if (
      res.status === 303 ||
      ((res.status === 301 || res.status === 302) && currentMethod === "POST")
    ) {
      currentMethod = "GET";
      currentBody = undefined;
    }
    // Never forward credentials to a different origin (and once
    // stripped, do not re-add them if a later hop returns to origin A).
    currentHeaders = netHeaders.headersForRedirect(
      currentHeaders,
      currentUrl,
      nextUrl,
    );
    currentUrl = nextUrl;
  }
  if (!res) throw codedError("net:network");
  return res;
}

async function readCapped(body) {
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > NET_FETCH_MAX_RESPONSE) {
      const room = NET_FETCH_MAX_RESPONSE - total;
      if (room > 0) chunks.push(value.slice(0, room));
      truncated = true;
      try {
        await reader.cancel();
      } catch {
        // Reader already closed; the capped body is what we return.
      }
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const all = new Uint8Array(
    chunks.reduce((sum, c) => sum + c.byteLength, 0),
  );
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { all, truncated };
}

async function readResponse(res, responseType) {
  let bodyText = "";
  let bodyBase64;
  let truncated = false;
  if (res.body && typeof res.body.getReader === "function") {
    const capped = await readCapped(res.body);
    truncated = capped.truncated;
    if (responseType === "base64") {
      bodyBase64 = Buffer.from(capped.all).toString("base64");
    } else {
      bodyText = new TextDecoder().decode(capped.all);
    }
  } else if (responseType === "base64") {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > NET_FETCH_MAX_RESPONSE) {
      bodyBase64 = buf.subarray(0, NET_FETCH_MAX_RESPONSE).toString("base64");
      truncated = true;
    } else {
      bodyBase64 = buf.toString("base64");
    }
  } else {
    const text = await res.text();
    if (text.length > NET_FETCH_MAX_RESPONSE) {
      bodyText = text.slice(0, NET_FETCH_MAX_RESPONSE);
      truncated = true;
    } else {
      bodyText = text;
    }
  }
  // Safe subset of response headers (MCP needs Mcp-Session-Id;
  // content-type/location are generally useful). Never cookies.
  const headerSubset = {};
  for (const key of ["content-type", "mcp-session-id", "location"]) {
    const value = res.headers.get(key);
    if (value) headerSubset[key] = value;
  }
  return {
    status: res.status,
    bodyText,
    ...(bodyBase64 !== undefined ? { bodyBase64 } : {}),
    truncated,
    headers: headerSubset,
  };
}

const lookupAll = (host) => dns.promises.lookup(host, { all: true });

function registerNetIpc({ ipcHandle, resolve = lookupAll }) {
  // Running requests that carry an id, so that the renderer can drop one.
  const netFetches = new Map();
  ipcHandle("net:fetch-cancel", async (_event, requestId) => {
    if (typeof requestId !== "string" || !NET_FETCH_ID.test(requestId)) return;
    netFetches.get(requestId)?.abort();
  });
  ipcHandle("net:fetch", async (_event, args) => {
    const request = validateRequest(args);
    const { timeout, requestId, responseType } = request;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    if (requestId) netFetches.set(requestId, controller);
    try {
      const res = await fetchFollowingRedirects(
        request,
        controller.signal,
        resolve,
      );
      return await readResponse(res, responseType);
    } catch {
      if (controller.signal.aborted) throw codedError("net:timeout");
      throw codedError("net:network");
    } finally {
      clearTimeout(timer);
      if (requestId) netFetches.delete(requestId);
    }
  });
}

module.exports = { registerNetIpc };
