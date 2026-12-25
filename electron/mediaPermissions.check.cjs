const test = require("node:test");
const assert = require("node:assert/strict");
const { answerPermission, createPermissionRules } = require("./mediaPermissions.cjs");
const { createScreenShare } = require("./screenShare.cjs");

const APP = "file:///app/dist/index.html";
const VDO = "https://vdo.ninja/?room=x";
const MAIN = { name: "main window" };
const STAGE = { name: "pop-out" };

function setup() {
  const share = createScreenShare({
    getSources: async () => [{ id: "screen:1:0" }],
    chooseSource: async (list) => list[0],
    systemPicks: false,
    isAllowedFrame: () => true,
    onResult: () => {},
  });
  const rules = createPermissionRules({
    isOwnPage: (url) => url === APP,
    isVdoUrl: (url) => url === VDO,
    isMainContents: (contents) => contents === MAIN,
    mayCapture: share.mayCapture,
    isCallContents: (contents) => contents === MAIN || contents === STAGE,
  });
  const ask = (requestingUrl, isMainFrame, contents = MAIN) =>
    rules.mayUse(contents, "display-capture", { requestingUrl, isMainFrame });
  return { share, rules, ask };
}

test("no page may record the screen without a click in Crew", async () => {
  const { ask } = setup();
  assert.equal(await ask(APP, true), false);
  assert.equal(await ask(VDO, false), false);
});

test("one click allows one recording, for the page it was meant for", async () => {
  const { share, ask } = setup();
  share.arm("share");
  assert.equal(await ask(APP, true), false);
  assert.equal(await ask(VDO, false, { name: "pop-out" }), false);
  assert.equal(await ask(VDO, false), true);
  assert.equal(await ask(VDO, false), false);
  share.disarm();
  share.arm("still");
  assert.equal(await ask(VDO, false), false);
  assert.equal(await ask(APP, true), true);
  share.disarm();
});

test("a withdrawn click allows nothing", async () => {
  const { share, ask } = setup();
  share.arm("share");
  share.disarm();
  assert.equal(await ask(VDO, false), false);
});

const media = (requestingUrl, ...mediaTypes) => ({ requestingUrl, mediaTypes });

test("a call page gets only the camera and mic that are on in Crew", () => {
  const { rules } = setup();
  const may = (...types) => rules.mayUse(MAIN, "media", media(VDO, ...types));
  assert.equal(may("audio"), false);
  assert.equal(may("video"), false);
  rules.setDevicesOn({ mic: true, camera: false });
  assert.equal(may("audio"), true);
  assert.equal(may("video"), false);
  assert.equal(may("audio", "video"), false);
  rules.setDevicesOn({ mic: false, camera: true });
  assert.equal(may("audio"), false);
  assert.equal(may("video"), true);
  rules.setDevicesOn({ mic: true, camera: true });
  assert.equal(may("audio", "video"), true);
  assert.equal(rules.mayUse(STAGE, "media", media(VDO, "video")), true);
});

test("anything that is not a plain yes turns a device off", () => {
  const { rules } = setup();
  for (const value of [undefined, null, "on", { mic: 1, camera: "yes" }]) {
    rules.setDevicesOn({ mic: true, camera: true });
    rules.setDevicesOn(value);
    assert.equal(rules.mayUse(MAIN, "media", media(VDO, "audio")), false);
    assert.equal(rules.mayUse(MAIN, "media", media(VDO, "video")), false);
  }
});

test("other windows, other pages and unclear requests get no camera or mic", () => {
  const { rules } = setup();
  rules.setDevicesOn({ mic: true, camera: true });
  const other = { name: "shared screen window" };
  assert.equal(rules.mayUse(other, "media", media(VDO, "audio")), false);
  assert.equal(rules.mayUse(MAIN, "media", media("https://x.test", "audio")), false);
  assert.equal(rules.mayUse(MAIN, "media", media(VDO)), false);
  assert.equal(rules.mayUse(MAIN, "media", { requestingUrl: VDO }), false);
  assert.equal(rules.mayUse(MAIN, "media", media(VDO, "other")), false);
  assert.equal(rules.mayUse(MAIN, "media", undefined), false);
});

test("Crew's own page may test the mic, but never opens a camera", () => {
  const { rules } = setup();
  assert.equal(rules.mayUse(MAIN, "media", media(APP, "audio")), true);
  rules.setDevicesOn({ mic: true, camera: true });
  assert.equal(rules.mayUse(MAIN, "media", media(APP, "video")), false);
});

test("only Crew's own page may show notifications", () => {
  const { rules } = setup();
  assert.equal(rules.mayUse(MAIN, "notifications", { requestingUrl: APP }), true);
  assert.equal(rules.mayUse(MAIN, "notifications", { requestingUrl: VDO }), false);
  assert.equal(rules.mayUse(MAIN, "geolocation", { requestingUrl: APP }), false);
});

test("every permission question gets exactly one answer", async () => {
  const answers = [];
  const answer = async (mayUse) => {
    await answerPermission(mayUse, (value) => answers.push(value));
  };
  await answer(() => true);
  await answer(() => false);
  await answer(async () => true);
  await answer(() => Promise.reject(new Error("no")));
  await answer(() => {
    throw new Error("no");
  });
  await answer(() => "yes");
  assert.deepEqual(answers, [true, false, true, false, false, false]);
  // The page can be gone by the time the owner chose.
  let calls = 0;
  await answerPermission(() => true, () => {
    calls += 1;
    throw new Error("page is gone");
  });
  assert.equal(calls, 1);
});
