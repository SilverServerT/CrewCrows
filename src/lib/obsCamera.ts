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
