/**
 * Screen sharing gate. Electron refuses getDisplayMedia unless the app names
 * the source. A page can ask without a user click, so a request only passes
 * right after the owner clicked a share button in Crew: one click, one request.
 */
const ARM_MS = 30_000;
const PICK_MS = 120_000;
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
}) {
  let armed = null;

  function disarm() {
    if (armed) clearTimeout(armed.timer);
    armed = null;
  }

  function arm(purpose) {
    disarm();
    if (!PURPOSES.has(purpose)) return false;
    const timer = setTimeout(() => {
      armed = null;
      onResult({ purpose, status: "timeout" });
    }, armMs);
    armed = { purpose, timer, captureTaken: false };
    return true;
  }

  /**
   * Whether a page may be given the screen capture permission now. Once per
   * click; the click itself stays for the display media request that follows.
   */
  function takeCapture(purpose) {
    if (!armed || armed.purpose !== purpose || armed.captureTaken) return false;
    armed = { ...armed, captureTaken: true };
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

  async function handle(request, callback) {
    if (!armed || !isAllowedFrame(request, armed.purpose)) {
      callback(null);
      return;
    }
    const { purpose } = armed;
    disarm();
    let source = null;
    let status = "cancelled";
    try {
      source = await pick();
      if (source) status = "started";
    } catch (err) {
      console.error("[crew] screen share failed:", err?.message ?? err);
      status = "failed";
    }
    try {
      callback(source ? { video: source } : null);
    } catch {
      // The page went away while the owner was choosing.
      status = "failed";
    }
    onResult({ purpose, status });
  }

  return { arm, disarm, handle, takeCapture };
}

module.exports = { createClickWatch, createScreenShare, systemPicksSource };
