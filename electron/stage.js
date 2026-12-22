const VDO_ORIGIN = "https://vdo.ninja";

const frame = document.getElementById("stage");
const pinButton = document.getElementById("pin");
const closeButton = document.getElementById("close");
const bridge = window.crewStage;

const target = new URLSearchParams(window.location.search).get("url") || "";
try {
  if (new URL(target).origin === VDO_ORIGIN) {
    frame.src = target;
  }
} catch {
  // Invalid target: leave the frame blank rather than embedding arbitrary pages.
}

// Forward VDO.Ninja events from the iframe to the main Crew window.
window.addEventListener("message", (event) => {
  if (event.source !== frame.contentWindow) return;
  if (event.origin !== VDO_ORIGIN) return;
  const data = event.data;
  if (!data || typeof data !== "object") return;
  try {
    bridge.sendEvent(data);
  } catch {
    // Some payloads (e.g. binary captures) cannot cross IPC; ignore those.
  }
});

// Forward commands from the main Crew window into the VDO iframe.
// Optional chaining keeps a missing/failed preload from killing the
// whole page script (buttons included) on load.
bridge?.onCommand((message) => {
  frame.contentWindow?.postMessage(message, VDO_ORIGIN);
});

function reflectPinned(pinned) {
  pinButton.setAttribute("aria-pressed", String(pinned));
  pinButton.textContent = pinned ? "Pinned" : "Pin";
}

void bridge?.isPinned().then(reflectPinned).catch(() => {});
bridge?.onPinnedChanged(reflectPinned);

pinButton.addEventListener("click", () => {
  const next = pinButton.getAttribute("aria-pressed") !== "true";
  void bridge?.setPinned(next).then(reflectPinned).catch(() => {});
});

closeButton.addEventListener("click", () => {
  bridge?.close();
});
