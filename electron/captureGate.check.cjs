const test = require("node:test");
const assert = require("node:assert/strict");
const { createCaptureGate } = require("./captureGate.cjs");
const setup = (pick = async () => "window:2") => {
  const misuse = [];
  let asked = 0;
  const gate = createCaptureGate({
    pick: () => { asked += 1; return pick(); },
    onMisuse: (p) => misuse.push(p),
    followMs: 15,
  });
  return { gate, misuse, asked: () => asked };
};
const wait = () => new Promise((r) => setTimeout(r, 40));

test("no click: no question and no permission", async () => {
  const t = setup();
  assert.equal(await t.gate.mayCapture("share"), false);
  assert.equal(t.asked(), 0);
});
test("the permission waits for the choice, and only that source is given", async () => {
  const t = setup();
  t.gate.arm("share");
  assert.equal(await t.gate.mayCapture("share"), true);
  assert.equal(t.gate.takeSource("still"), null);
  assert.equal(t.gate.takeSource("share"), "window:2");
  assert.equal(t.gate.takeSource("share"), null);
  await wait();
  assert.deepEqual(t.misuse, []);
});
test("cancelled: no permission, and the click is used up", async () => {
  const t = setup(async () => null);
  t.gate.arm("share");
  assert.equal(await t.gate.mayCapture("share"), false);
  assert.equal(await t.gate.mayCapture("share"), false);
  assert.equal(t.asked(), 1);
});
test("a recording that skips the display media request is noticed", async () => {
  const t = setup();
  t.gate.arm("share");
  assert.equal(await t.gate.mayCapture("share"), true);
  await wait();
  assert.deepEqual(t.misuse, ["share"]);
  assert.equal(t.gate.takeSource("share"), null);
});
