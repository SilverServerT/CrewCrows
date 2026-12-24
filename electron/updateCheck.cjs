// An update check asked for by the renderer (a peer runs a newer version).
// The request carries no data: what is offered comes from the updater's own
// feed only, and nothing restarts without a click.
const UPDATE_CHECK_GAP_MS = 10 * 60 * 1000;

/**
 * @param {{
 *   isEnabled: () => boolean,
 *   downloadedVersion: () => string | null,
 *   announceDownloaded: (version: string) => void,
 *   check: () => void,
 *   now?: () => number,
 * }} deps
 */
function createUpdateCheck({
  isEnabled,
  downloadedVersion,
  announceDownloaded,
  check,
  now = () => performance.now(),
}) {
  let last = null;
  return () => {
    if (!isEnabled()) return { status: "unavailable" };
    const at = now();
    if (last !== null && at - last < UPDATE_CHECK_GAP_MS) {
      return { status: "recent" };
    }
    last = at;
    const downloaded = downloadedVersion();
    if (downloaded) announceDownloaded(downloaded);
    else check();
    return { status: "checking" };
  };
}

module.exports = { createUpdateCheck, UPDATE_CHECK_GAP_MS };
