const { beforeEach, test } = require("node:test");
const assert = require("node:assert/strict");
const { registerForgetCrewIpc } = require("./forgetCrew.cjs");

let binds;
let calls;
let canSave;
let forget;

beforeEach(() => {
  binds = { crew: "/old", "crew:room": "/room", crew2: "/a", "crew2:room": "/b" };
  calls = [];
  canSave = true;
  const answer = (name) => (value) => {
    calls.push([name, value]);
    return true;
  };
  registerForgetCrewIpc({
    ipcRepoChange: (_channel, listener) => {
      forget = (...args) => listener({}, ...args);
    },
    projects: {
      validCrewId: (id) => (typeof id === "string" && id ? id : null),
      loadBinds: () => ({ ...binds }),
      saveBinds: (next) => {
        if (canSave) binds = next;
      },
    },
    hotload: { forgetHotDesignated: answer("hot") },
    getCloudWhisperConfig: () => ({ forgetRoom: answer("room") }),
  });
});

test("deletes this crew's links, build folders and whisper key, no others", async () => {
  assert.deepEqual(await forget("crew", "", "room-1"), { ok: true });
  assert.deepEqual(binds, { crew2: "/a", "crew2:room": "/b" });
  assert.deepEqual(calls, [["hot", "crew"], ["room", "room-1"]]);
});

test("says so when something stayed, and still tries the rest", async () => {
  canSave = false;
  assert.equal((await forget("crew", "", "room-1")).ok, false);
  assert.equal(calls.length, 2);
});

test("refuses broken input", async () => {
  for (const args of [[], ["", "", "room"], [7, "", "room"], ["crew", "", { a: 1 }]]) {
    assert.equal((await forget(...args)).ok, false);
  }
  assert.deepEqual(calls, []);
  assert.equal(Object.keys(binds).length, 4);
});
