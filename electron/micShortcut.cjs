/**
 * Global mute shortcut ownership (main process).
 *
 * An OS-level globalShortcut grab swallows the key before the focused page
 * sees it, so a shortcut that stays registered kills in-window hold-to-talk.
 * On X11/Windows the grab is therefore held only while the main window is
 * NOT focused; focusing releases it and the renderer handles keydown/keyup.
 *
 * Wayland registers through the desktop portal, where re-binding on every
 * focus change may prompt the user. There the grab is kept
 * (`releaseOnFocus: false`) and focused triggers are ignored as before.
 */
const REGISTER_FAILED =
  "Couldn't register that shortcut — it may be in use by another app or unsupported on this system.";
const REGISTER_INVALID =
  "Couldn't register that shortcut — it may be invalid or unsupported on this system.";
const BAD_ACCELERATOR = "Enter a valid shortcut (e.g. Ctrl+Shift+M).";

// A held shortcut arrives as a stream of triggers (key auto-repeat): one
// after the OS repeat delay, then a fast run. Toggling on each would flap the
// mic and could leave it live.
const REPEAT_DELAY_MAX_MS = 5000;
const REPEAT_GAP_MS = 150;
// Triggers this close together may be very slow auto-repeat, or the tail of a
// hold that stalled.
const SLOW_REPEAT_GAP_MS = 1200;
const REGRAB_RETRY_MS = 3000;

/**
 * One toggle per physical press. The first trigger acts immediately. A later
 * one is either another tap or auto-repeat, so it waits one repeat gap: if
 * another follows, the key is being held. When timing cannot tell them apart
 * the press is reported as `muteOnly`, so a wrong guess never opens the mic.
 */
function createPressFilter({
  onPress,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let last = -Infinity;
  let pending = null;
  let holding = false;
  let streak = 0;
  const cancel = () => {
    if (pending) clearTimer(pending.timer);
    pending = null;
  };
  return {
    trigger() {
      const at = now();
      const gap = at - last;
      last = at;
      cancel();
      if (gap < REPEAT_GAP_MS) {
        holding = true;
        return;
      }
      streak = !holding && gap <= SLOW_REPEAT_GAP_MS ? streak + 1 : 1;
      if (gap > REPEAT_DELAY_MAX_MS) {
        holding = false;
        onPress({ muteOnly: false });
        return;
      }
      const muteOnly = (holding && gap <= SLOW_REPEAT_GAP_MS) || streak >= 3;
      const timer = setTimer(() => {
        pending = null;
        holding = false;
        onPress({ muteOnly });
      }, REPEAT_GAP_MS);
      pending = { timer };
    },
    /** Settle a waiting tap now. It may be auto-repeat, so it can only mute. */
    flush() {
      if (!pending) return;
      cancel();
      onPress({ muteOnly: true });
    },
    reset() {
      cancel();
      last = -Infinity;
      holding = false;
      streak = 0;
    },
  };
}

function createMicShortcut({
  globalShortcut,
  isFocused,
  onToggle,
  onStatus = () => {},
  releaseOnFocus = true,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  pressFilter = createPressFilter({ onPress: (opts) => onToggle(opts) }),
}) {
  let wanted = null;
  let registered = null;
  let retryTimer = null;
  let lost = false;

  const stopRetry = () => {
    if (retryTimer !== null) clearTimer(retryTimer);
    retryTimer = null;
  };

  const release = () => {
    stopRetry();
    pressFilter.reset();
    if (!registered) return;
    try {
      globalShortcut.unregister(registered);
    } catch {
      // Already unregistered.
    }
    registered = null;
  };

  const acquire = () => {
    if (!wanted || registered === wanted) return { ok: true };
    try {
      const ok = globalShortcut.register(wanted, () => {
        if (!isFocused()) pressFilter.trigger();
      });
      if (!ok) return { ok: false, error: REGISTER_FAILED };
      registered = wanted;
      return { ok: true };
    } catch {
      return { ok: false, error: REGISTER_INVALID };
    }
  };

  // Another app can take the shortcut while we are focused. Say so once and
  // keep trying, or the user presses "mute" and nothing happens.
  const regrab = () => {
    stopRetry();
    const result = acquire();
    if (!result.ok) {
      if (!lost) onStatus(result.error);
      lost = true;
      retryTimer = setTimer(regrab, REGRAB_RETRY_MS);
      return;
    }
    if (lost) onStatus(null);
    lost = false;
  };

  return {
    /** Apply settings. Always probes registration so conflicts surface now. */
    set(args) {
      release();
      wanted = null;
      lost = false;
      if (!args || args.enabled !== true) return { ok: true, registered: false };
      const accelerator =
        typeof args.accelerator === "string" ? args.accelerator.trim() : "";
      if (
        !accelerator ||
        accelerator.length > 80 ||
        !/^[A-Za-z0-9+_-]+$/.test(accelerator)
      ) {
        return { ok: false, error: BAD_ACCELERATOR };
      }
      wanted = accelerator;
      const result = acquire();
      if (!result.ok) {
        wanted = null;
        return result;
      }
      if (releaseOnFocus && isFocused()) release();
      return { ok: true, registered: true };
    },
    onFocus() {
      if (!releaseOnFocus) return;
      pressFilter.flush();
      release();
    },
    onBlur() {
      regrab();
    },
  };
}

module.exports = { createMicShortcut, createPressFilter };
