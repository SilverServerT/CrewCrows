const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createUpdateCheck, UPDATE_CHECK_GAP_MS } = require("./updateCheck.cjs");

function rig({ enabled = true, downloaded = null } = {}) {
  const state = { now: 5, enabled, downloaded, checks: 0, announced: [] };
  const request = createUpdateCheck({
    isEnabled: () => state.enabled,
    downloadedVersion: () => state.downloaded,
    announceDownloaded: (version) => state.announced.push(version),
    check: () => {
      state.checks += 1;
    },
    now: () => state.now,
  });
  return { state, request };
}

describe("update check asked for by the renderer", () => {
  it("checks at most once per ten minutes", () => {
    const { state, request } = rig();
    assert.equal(UPDATE_CHECK_GAP_MS, 10 * 60 * 1000);
    assert.deepEqual(request(), { status: "checking" });
    assert.deepEqual(request(), { status: "recent" });
    state.now += UPDATE_CHECK_GAP_MS - 1;
    assert.deepEqual(request(), { status: "recent" });
    state.now += 1;
    assert.deepEqual(request(), { status: "checking" });
    assert.equal(state.checks, 2);
  });

  it("does nothing in a build that does not update itself", () => {
    const { state, request } = rig({ enabled: false });
    assert.deepEqual(request(), { status: "unavailable" });
    assert.equal(state.checks, 0);
    state.enabled = true;
    assert.deepEqual(request(), { status: "checking" });
  });

  it("shows a downloaded update again instead of checking", () => {
    const { state, request } = rig({ downloaded: "1.25.0" });
    assert.deepEqual(request(), { status: "checking" });
    assert.deepEqual(request(), { status: "recent" });
    assert.deepEqual(state.announced, ["1.25.0"]);
    assert.equal(state.checks, 0);
  });

  it("takes nothing from the caller", () => {
    const { request } = rig();
    assert.equal(request.length, 0);
    const read = (file) => fs.readFileSync(path.join(__dirname, file), "utf8");
    assert.match(
      read("main.cjs"),
      /ipcHandle\("update:check", \(\) => requestUpdateCheck\(\)\);/,
    );
    assert.match(
      read("preload.cjs"),
      /checkForUpdate: \(\) => ipcRenderer\.invoke\("update:check"\),/,
    );
  });
});
