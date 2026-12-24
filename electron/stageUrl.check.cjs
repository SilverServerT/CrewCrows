const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  MAX_STAGE_URL_LENGTH,
  MAX_SCREEN_URL_LENGTH,
  isAllowedVdoUrl,
} = require("./stageUrl.cjs");

const ORIGIN = "https://vdo.ninja";
const urlOfLength = (length, origin = ORIGIN) => {
  const head = `${origin}/?base64css=`;
  return head + "a".repeat(length - head.length);
};
const stageOk = (url) => isAllowedVdoUrl(url, ORIGIN, MAX_STAGE_URL_LENGTH);

describe("pop-out URL limits", () => {
  it("accepts the stage URLs that Grid, Row, Tiles and voice rooms build", () => {
    for (const length of [2904, 7396, 7951]) {
      assert.equal(stageOk(urlOfLength(length)), true, String(length));
    }
  });

  it("stops at what the server answers (8193 passed, 8195 gave 414)", () => {
    assert.ok(MAX_STAGE_URL_LENGTH <= 8193);
    assert.equal(stageOk(urlOfLength(MAX_STAGE_URL_LENGTH)), true);
    assert.equal(stageOk(urlOfLength(MAX_STAGE_URL_LENGTH + 1)), false);
  });

  it("keeps the smaller limit for screen windows", () => {
    assert.equal(MAX_SCREEN_URL_LENGTH, 4096);
    assert.equal(
      isAllowedVdoUrl(urlOfLength(4097), ORIGIN, MAX_SCREEN_URL_LENGTH),
      false,
    );
  });

  it("still rejects other origins and non-URLs", () => {
    for (const url of [
      urlOfLength(200, "http://vdo.ninja"),
      urlOfLength(200, "https://vdo.ninja.example"),
      "javascript:alert(1)",
      "not a url",
      "",
      undefined,
      { toString: () => ORIGIN },
    ]) {
      assert.equal(stageOk(url), false);
    }
  });
});
