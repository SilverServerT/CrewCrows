const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createMicShortcut, createPressFilter } = require("./micShortcut.cjs");

function rig({ focused = false, accept = true, releaseOnFocus } = {}) {
  const grabs = new Map();
  const state = { focused, toggles: 0, accept, statuses: [], retry: null };
  const shortcut = createMicShortcut({
    globalShortcut: {
      register: (acc, cb) => {
        if (!state.accept) return false;
        grabs.set(acc, cb);
        return true;
      },
      unregister: (acc) => grabs.delete(acc),
    },
    isFocused: () => state.focused,
    onToggle: () => {
      state.toggles += 1;
    },
    onStatus: (error) => state.statuses.push(error),
    setTimer: (fn) => (state.retry = fn),
    clearTimer: () => (state.retry = null),
    releaseOnFocus,
  });
  return { grabs, state, shortcut };
}
const ON = { enabled: true, accelerator: "CommandOrControl+Shift+M" };

describe("mic shortcut ownership", () => {
  it("does not hold the grab while focused so the page gets the key", () => {
    const { grabs, state, shortcut } = rig({ focused: true });
    assert.deepEqual(shortcut.set(ON), { ok: true, registered: true });
    assert.equal(grabs.size, 0);
    state.focused = false;
    shortcut.onBlur();
    assert.equal(grabs.size, 1);
    grabs.get(ON.accelerator)();
    assert.equal(state.toggles, 1);
    state.focused = true;
    shortcut.onFocus();
    assert.equal(grabs.size, 0);
  });

  it("reports conflicts even when set while focused", () => {
    const { grabs, state, shortcut } = rig({ focused: true, accept: false });
    assert.equal(shortcut.set(ON).ok, false);
    state.accept = true;
    shortcut.onBlur();
    assert.equal(grabs.size, 0);
  });

  it("disabling releases the grab and blur does not bring it back", () => {
    const { grabs, shortcut } = rig();
    shortcut.set(ON);
    assert.equal(grabs.size, 1);
    shortcut.set({ enabled: false, accelerator: ON.accelerator });
    shortcut.onBlur();
    assert.equal(grabs.size, 0);
  });

  it("rebinding drops the old accelerator", () => {
    const { grabs, shortcut } = rig();
    shortcut.set(ON);
    shortcut.set({ enabled: true, accelerator: "F9" });
    assert.deepEqual([...grabs.keys()], ["F9"]);
  });

  it("rejects malformed accelerators", () => {
    const { grabs, shortcut } = rig();
    for (const accelerator of ["", "a b", "x".repeat(81), null]) {
      assert.equal(shortcut.set({ enabled: true, accelerator }).ok, false);
    }
    assert.equal(grabs.size, 0);
  });

  it("Wayland mode keeps the grab and ignores focused triggers", () => {
    const { grabs, state, shortcut } = rig({ focused: true, releaseOnFocus: false });
    shortcut.set(ON);
    shortcut.onFocus();
    assert.equal(grabs.size, 1);
    grabs.get(ON.accelerator)();
    assert.equal(state.toggles, 0);
  });
});

describe("losing the shortcut to another app", () => {
  it("reports a failed re-grab once, retries, and reports recovery", () => {
    const { grabs, state, shortcut } = rig({ focused: true });
    shortcut.set(ON);
    state.accept = false;
    state.focused = false;
    shortcut.onBlur();
    assert.equal(state.statuses.length, 1);
    assert.match(state.statuses[0], /in use by another app/);
    state.retry();
    assert.equal(state.statuses.length, 1);
    state.accept = true;
    state.retry();
    assert.equal(grabs.size, 1);
    assert.equal(state.statuses.at(-1), null);
    assert.equal(state.statuses.length, 2);
  });

  it("stops retrying once focused or disabled", () => {
    for (const stop of [
      (s) => s.onFocus(),
      (s) => s.set({ enabled: false, accelerator: "" }),
    ]) {
      const { state, shortcut } = rig({ focused: true });
      shortcut.set(ON);
      state.accept = false;
      shortcut.onBlur();
      assert.equal(typeof state.retry, "function");
      stop(shortcut);
      assert.equal(state.retry, null);
    }
  });
});

describe("one toggle per physical press", () => {
  // Replays trigger timestamps against a virtual clock; returns press times.
  function replay(times) {
    let clock = 0;
    let timer = null;
    const presses = [];
    replay.muteOnly = [];
    const filter = createPressFilter({
      onPress: (opts) => {
        presses.push(clock);
        replay.muteOnly.push(Boolean(opts && opts.muteOnly));
      },
      now: () => clock,
      setTimer: (fn, ms) => (timer = { fn, at: clock + ms }),
      clearTimer: () => (timer = null),
    });
    const advance = (to) => {
      if (timer && timer.at <= to) {
        const due = timer;
        timer = null;
        clock = due.at;
        due.fn();
      }
      clock = to;
    };
    for (const at of times) {
      advance(at);
      filter.trigger();
    }
    advance(clock + 5000);
    return presses;
  }

  const held = (start, delay, gap, count) => [
    start,
    ...Array.from({ length: count }, (_, i) => start + delay + i * gap),
  ];

  it("holding the key toggles exactly once", () => {
    assert.deepEqual(replay(held(0, 660, 40, 40)), [0]);
    assert.deepEqual(replay(held(0, 250, 33, 40)), [0]);
    assert.deepEqual(replay(held(0, 1000, 100, 20)), [0]);
  });

  it("separate taps all count, including a quick double tap", () => {
    assert.equal(replay([0, 2000, 4000]).length, 3);
    assert.equal(replay([0, 300]).length, 2);
    assert.equal(replay([0, 300, 600, 900]).length, 4);
  });

  it("a tap after a long hold counts", () => {
    assert.equal(replay([...held(0, 660, 40, 20), 1900]).length, 2);
  });

  // Final mic state after a trigger stream, starting live or muted.
  const endsLive = (times, live) => {
    replay(times);
    return replay.muteOnly.reduce((on, muteOnly) => !on && !muteOnly, live);
  };

  it("a stall inside a hold is still the same press", () => {
    assert.deepEqual(replay([0, 500, 533, 566, 766, 799]), [0]);
    assert.deepEqual(replay([0, 500, 533, 566, 2566, 2580, 2613]), [0]);
  });

  it("releasing right after a stall cannot re-open the mic", () => {
    assert.equal(endsLive([0, 500, 533, 566, 766], true), false);
    assert.equal(endsLive([0, 500, 533, 566, 1166], true), false);
  });

  it("very slow key repeat ends muted, never live", () => {
    for (const live of [true, false]) {
      assert.equal(endsLive([0, 500, 700, 900, 1100], live), false);
      assert.equal(endsLive([0, 500, 700, 900, 1100, 1300], live), false);
    }
  });

  it("a long repeat delay does not count as a second press", () => {
    assert.deepEqual(replay([0, 1500, 1533, 1566]), [0]);
  });

  it("a deliberate double tap can still unmute", () => {
    assert.equal(endsLive([0, 300], true), true);
  });

  it("gaining focus keeps a waiting tap, but only as a mute", () => {
    const calls = [];
    let clock = 0;
    const filter = createPressFilter({
      onPress: (opts) => calls.push(opts),
      now: () => clock,
      setTimer: () => 1,
      clearTimer: () => {},
    });
    filter.trigger();
    clock = 300;
    filter.trigger();
    filter.flush();
    assert.equal(calls.length, 2);
    assert.equal(calls[1].muteOnly, true);
    filter.flush();
    assert.equal(calls.length, 2);
  });
});
