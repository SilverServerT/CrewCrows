const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createLandingGate, normalizeHead } = require("./landingGate.cjs");

const REPO = "/tmp/repo";
const HEAD = "a".repeat(40);
const OTHER_HEAD = "b".repeat(40);

describe("landing verification proof gate", () => {
  it("issues a proof only for a passed verify on a valid 40-hex head", () => {
    const gate = createLandingGate();
    assert.equal(
      gate.recordVerify({ repoKey: REPO, head: HEAD, passed: false }),
      null,
    );
    assert.equal(
      gate.recordVerify({ repoKey: REPO, head: "not-a-sha", passed: true }),
      null,
    );
    assert.equal(
      gate.recordVerify({ repoKey: "", head: HEAD, passed: true }),
      null,
    );
    const token = gate.recordVerify({
      repoKey: REPO,
      head: HEAD,
      argvKey: '["npm","test"]',
      passed: true,
    });
    assert.match(token, /^[0-9a-f]{36}$/);
    assert.equal(
      gate.checkLandProof({ repoKey: REPO, head: HEAD, proof: token }),
      true,
    );
  });

  it("rejects missing, wrong, cross-head and cross-repo proofs", () => {
    const gate = createLandingGate();
    const token = gate.recordVerify({
      repoKey: REPO,
      head: HEAD,
      passed: true,
    });
    assert.equal(
      gate.checkLandProof({ repoKey: REPO, head: HEAD, proof: "" }),
      false,
    );
    assert.equal(
      gate.checkLandProof({ repoKey: REPO, head: HEAD, proof: "nope" }),
      false,
    );
    assert.equal(
      gate.checkLandProof({ repoKey: REPO, head: OTHER_HEAD, proof: token }),
      false,
    );
    assert.equal(
      gate.checkLandProof({ repoKey: "/tmp/other", head: HEAD, proof: token }),
      false,
    );
    assert.equal(
      gate.checkLandProof({ repoKey: REPO, head: HEAD.toUpperCase(), proof: token }),
      true,
    );
  });

  it("expires proofs and replaces old proofs for the same repo+head", () => {
    let clock = 1000;
    const gate = createLandingGate({ now: () => clock, ttlMs: 5000 });
    const first = gate.recordVerify({ repoKey: REPO, head: HEAD, passed: true });
    const second = gate.recordVerify({ repoKey: REPO, head: HEAD, passed: true });
    assert.notEqual(first, second);
    assert.equal(
      gate.checkLandProof({ repoKey: REPO, head: HEAD, proof: first }),
      false,
    );
    assert.equal(
      gate.checkLandProof({ repoKey: REPO, head: HEAD, proof: second }),
      true,
    );
    clock += 5001;
    assert.equal(
      gate.checkLandProof({ repoKey: REPO, head: HEAD, proof: second }),
      false,
    );
  });

  it("normalizes only full 40-hex commit SHAs", () => {
    assert.equal(normalizeHead(` ${"A".repeat(40)} `), "a".repeat(40));
    assert.equal(normalizeHead("main"), "");
    assert.equal(normalizeHead("a".repeat(39)), "");
  });
});
