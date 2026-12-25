const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { headersForRedirect, stripSensitiveHeaders } = require("./netHeaders.cjs");

describe("net:fetch redirect header safety", () => {
  const headers = {
    Authorization: "Bearer secret-1",
    "X-API-Key": "key-2",
    "xi-api-key": "key-3",
    "x-goog-api-key": "key-4",
    "Mcp-Session-Id": "session-5",
    Accept: "application/json",
    "Content-Type": "application/json",
  };

  it("strips authorization and API-key/token headers directly", () => {
    assert.deepEqual(stripSensitiveHeaders(headers), {
      Accept: "application/json",
      "Content-Type": "application/json",
    });
  });

  it("keeps headers on same-origin redirects", () => {
    const out = headersForRedirect(
      headers,
      "https://api.example.com/v1/a",
      "https://api.example.com/v1/b",
    );
    assert.equal(out.Authorization, "Bearer secret-1");
    assert.equal(out["X-API-Key"], "key-2");
    assert.equal(out["x-goog-api-key"], "key-4");
  });

  it("drops credentials on cross-origin redirects (and never re-adds)", () => {
    const cross = headersForRedirect(
      headers,
      "https://api.example.com/v1/a",
      "https://evil.example/collect",
    );
    assert.deepEqual(cross, {
      Accept: "application/json",
      "Content-Type": "application/json",
    });
    const scheme = headersForRedirect(
      headers,
      "http://api.example.com/v1/a",
      "https://api.example.com/v1/b",
    );
    assert.equal(scheme.Authorization, undefined);
    assert.equal(scheme["xi-api-key"], undefined);
    assert.equal(scheme.Accept, "application/json");
  });
});
