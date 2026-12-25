/**
 * Screen sharing gate. Electron refuses getDisplayMedia unless the app names
 * the source. A page can ask without a user click, so a request only passes
 * right after the owner clicked a share button in Crew: one click, one request.
 *
 * Electron asks twice: may this page record (`mayCapture`), then what
 * (`handle`). The owner chooses during the first question, because an older
 * kind of request never asks the second one.
 */
const ARM_MS = 30_000;
const PICK_MS = 120_000;
/** Electron asks its second question within milliseconds after a yes. */
const FOLLOW_MS = 1000;
const MAX_CHOICES = 12;
const PURPOSES = new Set(["share", "still"]);

/**
 * Wayland shows its own chooser inside getSources; elsewhere Crew must ask.
 * Only when everything points to Wayland: a wrong yes would share the whole
 * screen unasked, a wrong no is one question too many. `ozone` is the
 * --ozone-platform switch.
 */
function systemPicksSource({ platform, env, ozone = "" }) {
  return (
    platform === "linux" &&
    env.CREW_OZONE !== "x11" &&
    ozone !== "x11" &&
    env.XDG_SESSION_TYPE === "wayland" &&
    Boolean(env.WAYLAND_DISPLAY)
  );
}

const CLICK_MS = 2000;
const CLICKS = /^(mouse(Down|Up)|rawKeyDown|key(Down|Up)|touch(Start|End)|gestureTap)$/;

/**
 * Remembers when the owner last really clicked or pressed a key in Crew's
 * window. Told by Electron, so a script in the page can't pretend it.
 */
function createClickWatch({ now = Date.now, withinMs = CLICK_MS } = {}) {
  let last = -Infinity;
  const isRecent = () => now() - last <= withinMs;
  return {
    seen: (input) => {
      if (CLICKS.test(input?.type)) last = now();
    },
    isRecent,
    /** The same, for something that may happen only once per click. */
    use: () => {
      const recent = isRecent();
      last = -Infinity;
      return recent;
    },
  };
}

function withTimeout(promise, ms) {
  let timer;
  const late = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Choosing took too long")), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

function createScreenShare({
  getSources,
  chooseSource,
  systemPicks,
  isAllowedFrame,
  onResult,
  armMs = ARM_MS,
  pickMs = PICK_MS,
  followMs = FOLLOW_MS,
}) {
  let armed = null;
  /** The source the owner chose, until the page asks for it. */
  let granted = null;
  /** What the owner is choosing a source for right now. */
  let choosing = null;
  /** Goes up at every new click or withdrawal, so a late choice is dropped. */
  let turn = 0;

  function clearArmed() {
    if (armed) clearTimeout(armed.timer);
    armed = null;
  }

  function clearGranted() {
    if (granted) clearTimeout(granted.timer);
    granted = null;
  }

  function disarm() {
    turn += 1;
    choosing = null;
    clearArmed();
    clearGranted();
  }

  function arm(purpose) {
    if (!PURPOSES.has(purpose)) return false;
    // A screenshot must not silently push aside a share, or the reverse.
    const busy = choosing ?? granted?.purpose;
    if (busy && busy !== purpose) return false;
    disarm();
    const timer = setTimeout(() => {
      armed = null;
      onResult({ purpose, status: "timeout" });
    }, armMs);
    armed = { purpose, timer };
    return true;
  }

  async function pick() {
    const sources = await withTimeout(
      getSources({
        types: ["screen", "window"],
        thumbnailSize: { width: 0, height: 0 },
      }),
      pickMs,
    );
    if (systemPicks) return sources[0] ?? null;
    if (sources.length === 0) throw new Error("Nothing to share was found");
    return chooseSource(sources.slice(0, MAX_CHOICES));
  }

  /**
   * Whether a page may record the screen now. Uses up the click and shows the
   * chooser; only a chosen source is a yes.
   */
  async function mayCapture(purpose) {
    if (!armed || armed.purpose !== purpose) return false;
    clearArmed();
    const mine = turn;
    choosing = purpose;
    let source = null;
    let status = "cancelled";
    try {
      source = await pick();
    } catch (err) {
      console.error("[crew] screen share failed:", err?.message ?? err);
      status = "failed";
    }
    if (mine !== turn) return false;
    choosing = null;
    if (!source) {
      onResult({ purpose, status });
      return false;
    }
    // No second question means the page may record something else than what
    // was chosen. The renderer then removes the page, which ends it.
    const timer = setTimeout(() => {
      granted = null;
      onResult({ purpose, status: "misused" });
    }, followMs);
    granted = { purpose, source, timer };
    return true;
  }

  /** Electron's second question: gives only the source already chosen. */
  function handle(request, callback) {
    if (!granted || !isAllowedFrame(request, granted.purpose)) {
      callback(null);
      return;
    }
    const { purpose, source } = granted;
    clearGranted();
    let status = "started";
    try {
      callback({ video: source });
    } catch {
      // The page went away in the meantime.
      status = "failed";
    }
    onResult({ purpose, status });
  }

  return { arm, disarm, handle, mayCapture };
}

module.exports = { createClickWatch, createScreenShare, systemPicksSource };
