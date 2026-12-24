// Which crew:// links the app accepts, run against the
// parser the app really uses. The codes are made up.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  CREW_DEEP_LINK_MAX_LENGTH,
  crewCodeFromDeepLink,
} = require("./joinLink.cjs");

const code = "crew1.eyJuYW1lIjoiYSIsInJvb20iOiJyIiwicGFzc3dvcmQiOiJwIn0";
const prefix = "crew://join/";

describe("crewCodeFromDeepLink", () => {
  it("accepts exactly crew://join/<code>", () => {
    assert.equal(crewCodeFromDeepLink(`${prefix}${code}`), code);
  });

  for (const [what, link] of [
    ["an empty text", ""],
    ["another scheme", `https://example.com/join/${code}`],
    ["a missing code", prefix],
    ["an extra path part", `${prefix}${code}/extra`],
    ["a trailing slash", `${prefix}${code}/`],
    ["a query", `${prefix}${code}?x=1`],
    ["a fragment", `${prefix}${code}#frag`],
    ["another host", `crew://other/${code}`],
    ["a code without the crew1 mark", `${prefix}notacode`],
    ["an empty crew1 code", `${prefix}crew1.`],
    ["a trailing space", `${prefix}${code} `],
    ["a leading space", ` ${prefix}${code}`],
    ["long text that is no link", "x".repeat(4097)],
    ["a link that is far too long", `${prefix}${code}${"a".repeat(4096)}`],
  ]) {
    it(`refuses ${what}`, () => assert.equal(crewCodeFromDeepLink(link), null));
  }

  it("refuses anything that is not text", () => {
    for (const value of [undefined, null, 7, {}, [`${prefix}${code}`]]) {
      assert.equal(crewCodeFromDeepLink(value), null);
    }
  });

  it("accepts a link of the maximum length and refuses one more character", () => {
    assert.equal(CREW_DEEP_LINK_MAX_LENGTH, 4096);
    const start = `${prefix}crew1.`;
    const longest = start + "a".repeat(CREW_DEEP_LINK_MAX_LENGTH - start.length);
    assert.equal(crewCodeFromDeepLink(longest), longest.slice(prefix.length));
    assert.equal(crewCodeFromDeepLink(`${longest}a`), null);
  });
});
