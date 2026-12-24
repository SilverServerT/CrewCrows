const test = require("node:test");
const assert = require("node:assert/strict");
const { createScreenShare, systemPicksSource } = require("./screenShare.cjs");

const SCREEN = { id: "screen:1:0", name: "Entire screen" };
const WINDOW = { id: "window:2:0", name: "Editor" };

function setup(over = {}) {
  const results = [];
  const calls = { sources: 0 };
  const gate = createScreenShare({
    getSources: async () => {
      calls.sources += 1;
      return [SCREEN, WINDOW];
    },
    chooseSource: async (list) => list[1],
    systemPicks: false,
    isAllowedFrame: () => true,
    onResult: (r) => results.push(r),
    ...over,
  });
  const ask = async () => {
    let answer;
    await gate.handle({}, (value) => {
      answer = value;
    });
    return answer;
  };
  return { gate, results, calls, ask };
}

test("a page that asks without a click in Crew gets nothing", async () => {
  const { ask, calls } = setup();
  assert.equal(await ask(), null);
  assert.equal(calls.sources, 0);
});

test("one click allows exactly one request, with the chosen source", async () => {
  const { gate, ask, results } = setup();
  assert.equal(gate.arm("share"), true);
  assert.deepEqual(await ask(), { video: WINDOW });
  assert.equal(await ask(), null);
  assert.deepEqual(results, [{ purpose: "share", status: "started" }]);
});

test("the wrong page is refused and doesn't use up the click", async () => {
  let allowed = false;
  const { gate, ask, calls } = setup({ isAllowedFrame: () => allowed });
  gate.arm("share");
  assert.equal(await ask(), null);
  assert.equal(calls.sources, 0);
  allowed = true;
  assert.deepEqual(await ask(), { video: WINDOW });
});

test("the system's own chooser is not followed by a second question", async () => {
  const { gate, ask } = setup({
    systemPicks: true,
    getSources: async () => [SCREEN],
    chooseSource: async () => assert.fail("asked twice"),
  });
  gate.arm("share");
  assert.deepEqual(await ask(), { video: SCREEN });
});

test("cancelling and failing are reported and share nothing", async () => {
  const cancelled = setup({ chooseSource: async () => null });
  cancelled.gate.arm("share");
  assert.equal(await cancelled.ask(), null);
  assert.equal(cancelled.results[0].status, "cancelled");

  const failed = setup({ getSources: () => new Promise(() => {}), pickMs: 10 });
  failed.gate.arm("share");
  assert.equal(await failed.ask(), null);
  assert.equal(failed.results[0].status, "failed");
});

test("a click expires, can be withdrawn and needs a known purpose", async () => {
  const { gate, ask, results } = setup({ armMs: 10 });
  assert.equal(gate.arm("other"), false);
  gate.arm("share");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(await ask(), null);
  assert.deepEqual(results, [{ purpose: "share", status: "timeout" }]);
  gate.arm("share");
  gate.disarm();
  assert.equal(await ask(), null);
});

test("only a Wayland session brings its own chooser", () => {
  const wayland = { XDG_SESSION_TYPE: "wayland" };
  assert.equal(systemPicksSource({ platform: "linux", env: wayland }), true);
  assert.equal(systemPicksSource({ platform: "linux", env: { ...wayland, CREW_OZONE: "x11" } }), false);
  assert.equal(systemPicksSource({ platform: "linux", env: {} }), false);
  assert.equal(systemPicksSource({ platform: "win32", env: {} }), false);
});
