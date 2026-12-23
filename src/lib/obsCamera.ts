/**
 * Detect the OBS Virtual Camera device used as the screen-share fallback:
 * members capture a window in OBS, start Virtual Camera, and Crew publishes
 * it as their camera tile (works everywhere, no native capture needed).
 */
export function isObsVirtualCamera(label?: string | null): boolean {
  const text = (label ?? "").trim().toLowerCase();
  if (!text) return false;
  return /\bobs\b/.test(text) && text.includes("virtual");
}


/**
 * True for any virtual camera device. Main webcam selection must stay on a
 * physical camera (e.g. C920); virtual cameras are reserved for screen/window
 * sharing (OBS Virtual Camera fallback guest).
 */
export function isVirtualCamera(label?: string | null): boolean {
  const text = (label ?? "").trim().toLowerCase();
  if (!text) return false;
  if (isObsVirtualCamera(text)) return true;
  return (
    /virtual\s*camera/.test(text) ||
    /virtualcam/.test(text) ||
    /v4l2loopback/.test(text) ||
    /\b(droidcam|manycam|snap camera|xsplit|iriun)\b/.test(text)
  );
}
