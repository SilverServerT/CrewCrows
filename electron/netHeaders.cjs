/**
 * Helpers for the main-process net:fetch proxy. Redirects to another origin
 * must never receive credentials from the original request (Authorization,
 * API keys/tokens, etc.). Kept pure + checked with node:test.
 */

const SENSITIVE_HEADER_RE =
  /^(?:(?:proxy-)?authorization|api-key|x-api-key|xi-api-key|x-goog-api-key|x-auth-token|x-access-token|mcp-session-id)$|api[-_]?key|token/i;

function stripSensitiveHeaders(headers) {
  const out = {};
  if (!headers || typeof headers !== "object") return out;
  for (const [key, value] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_RE.test(key)) continue;
    out[key] = value;
  }
  return out;
}

function originOf(url) {
  try {
    return new URL(String(url)).origin;
  } catch {
    return "";
  }
}

/** Returns headers for a hop: drop auth/API-key headers if origin changed. */
function headersForRedirect(headers, fromUrl, toUrl) {
  if (!headers || typeof headers !== "object") return {};
  if (originOf(fromUrl) === originOf(toUrl)) return { ...headers };
  return stripSensitiveHeaders(headers);
}

module.exports = { SENSITIVE_HEADER_RE, stripSensitiveHeaders, headersForRedirect };
