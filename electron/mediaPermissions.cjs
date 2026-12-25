"use strict";

/**
 * Which page may use the camera, mic, screen or notifications.
 *
 * A call page (VDO.Ninja) gets the camera or mic only while that device is on
 * in Crew. So nothing that happens inside that page, such as a redirect or a
 * question from someone else in the room, can open one Crew shows as off.
 * Muting is something else: a muted mic is on, and `micGuard.ts` keeps it
 * silent.
 *
 * A page can also record the screen without getDisplayMedia, through the older
 * getUserMedia({ video: { mandatory: { chromeMediaSource: "desktop" } } }).
 * That skips the display media handler, but Electron asks for the
 * "display-capture" permission in both cases. So that permission, too, is
 * given only once per click on a share button in Crew, and only after the
 * owner chose what to share.
 */
function createPermissionRules({
  isOwnPage,
  isVdoUrl,
  isMainContents,
  isCallContents,
  mayCapture,
}) {
  let devicesOn = { mic: false, camera: false };

  /** What the owner switched on in Crew. Anything but `true` is off. */
  function setDevicesOn(wanted) {
    devicesOn = {
      mic: wanted?.mic === true,
      camera: wanted?.camera === true,
    };
  }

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

  function mayUseDevices(contents, details) {
    const types = details?.mediaTypes;
    if (!Array.isArray(types) || types.length === 0) return false;
    // Crew's own page only listens for the mic test in Settings.
    if (isOwnPage(urlOf(details))) {
      return isMainContents(contents) && types.every((t) => t === "audio");
    }
    if (!isVdoUrl(urlOf(details)) || !isCallContents(contents)) return false;
    return types.every(
      (t) =>
        (t === "audio" && devicesOn.mic) || (t === "video" && devicesOn.camera),
    );
  }

  /**
   * Decide one permission request. For a screen capture this uses up the
   * click and gives a promise: the owner is choosing.
   */
  function mayUse(contents, permission, details) {
    if (permission === "media") return mayUseDevices(contents, details);
    const url = urlOf(details);
    if (permission === "notifications") return isOwnPage(url);
    if (permission !== "display-capture") return false;
    if (!isOwnPage(url) && !isVdoUrl(url)) return false;
    const purpose = capturePurpose(contents, details);
    return purpose !== null && mayCapture(purpose);
  }

  return { mayUse, setDevicesOn };
}

/**
 * Answers one permission question exactly once. Only a plain `true` is a yes;
 * an error is a no.
 */
async function answerPermission(mayUse, callback) {
  let allowed = false;
  try {
    allowed = (await mayUse()) === true;
  } catch (err) {
    console.error("[crew] permission check failed:", err?.message ?? err);
  }
  try {
    callback(allowed);
  } catch {
    // The page went away while the owner was choosing.
  }
}

module.exports = { answerPermission, createPermissionRules };
