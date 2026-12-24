/** Checks for the VDO.Ninja URLs that pop-out windows may load. */

// VDO.Ninja answers 414 from about 8,195 characters (measured 2026-12-24).
// Themed stage URLs are normally up to about 7,950.
const MAX_STAGE_URL_LENGTH = 8192;
// Screen views carry no theme and stay far below this.
const MAX_SCREEN_URL_LENGTH = 4096;

function isAllowedVdoUrl(url, origin, maxLength) {
  if (typeof url !== "string" || url.length > maxLength) return false;
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

module.exports = {
  MAX_STAGE_URL_LENGTH,
  MAX_SCREEN_URL_LENGTH,
  isAllowedVdoUrl,
};
