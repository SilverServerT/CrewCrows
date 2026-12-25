"use strict";

/**
 * Which page may use the camera, mic, screen or notifications.
 *
 * A page can also record the screen without getDisplayMedia, through the older
 * getUserMedia({ video: { mandatory: { chromeMediaSource: "desktop" } } }).
 * That skips the display media handler, but Electron asks for the
 * "display-capture" permission in both cases. So that permission, too, is
 * given only once per click on a share button in Crew.
 */
function createPermissionRules({
  isTrustedUrl,
  isVdoUrl,
  isMainContents,
  takeCapture,
}) {
  const urlOf = (details) =>
    details?.requestingUrl || details?.url || details?.securityOrigin || "";

  /** Crew's own page takes stills; the VDO frame inside it shares live. */
  function capturePurpose(contents, details) {
    if (!isMainContents(contents)) return null;
    if (details.isMainFrame === true) return "still";
    return details.isMainFrame === false && isVdoUrl(urlOf(details))
      ? "share"
      : null;
  }

  /** Decide one permission request. Uses up the click for a screen capture. */
  function mayUse(contents, permission, details) {
    if (!isTrustedUrl(urlOf(details))) return false;
    if (permission === "media" || permission === "notifications") return true;
    if (permission !== "display-capture") return false;
    const purpose = capturePurpose(contents, details);
    return purpose !== null && takeCapture(purpose);
  }

  return { mayUse };
}

module.exports = { createPermissionRules };
