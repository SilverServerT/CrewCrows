const test = require("node:test");
const assert = require("node:assert/strict");
const { createPermissionRules } = require("./mediaPermissions.cjs");
const { createScreenShare } = require("./screenShare.cjs");

const APP = "file:///app/dist/index.html";
const VDO = "https://vdo.ninja/?room=x";
const MAIN = { name: "main window" };

function setup() {
  const share = createScreenShare({
    getSources: async () => [],
    chooseSource: async () => null,
    systemPicks: false,
    isAllowedFrame: () => true,
    onResult: () => {},
  });
  const rules = createPermissionRules({
    isTrustedUrl: (url) => url === APP || url === VDO,
    isVdoUrl: (url) => url === VDO,
    isMainContents: (contents) => contents === MAIN,
    takeCapture: share.takeCapture,
  });
  const ask = (requestingUrl, isMainFrame, contents = MAIN) =>
    rules.mayUse(contents, "display-capture", { requestingUrl, isMainFrame });
  return { share, rules, ask };
}

test("no page may record the screen without a click in Crew", () => {
  const { ask } = setup();
  assert.equal(ask(APP, true), false);
  assert.equal(ask(VDO, false), false);
});

test("one click allows one recording, for the page it was meant for", () => {
  const { share, ask } = setup();
  share.arm("share");
  assert.equal(ask(APP, true), false);
  assert.equal(ask(VDO, false, { name: "pop-out" }), false);
  assert.equal(ask(VDO, false), true);
  assert.equal(ask(VDO, false), false);
  share.arm("still");
  assert.equal(ask(VDO, false), false);
  assert.equal(ask(APP, true), true);
  share.disarm();
});

test("a withdrawn click allows nothing", () => {
  const { share, ask } = setup();
  share.arm("share");
  share.disarm();
  assert.equal(ask(VDO, false), false);
});

test("camera, mic and notifications still need a trusted page only", () => {
  const { rules } = setup();
  for (const permission of ["media", "notifications"]) {
    assert.equal(rules.mayUse(MAIN, permission, { requestingUrl: VDO }), true);
    assert.equal(rules.mayUse(MAIN, permission, { requestingUrl: "https://x.test" }), false);
  }
  assert.equal(rules.mayUse(MAIN, "geolocation", { requestingUrl: VDO }), false);
  assert.equal(rules.mayUse(MAIN, "media", undefined), false);
});
