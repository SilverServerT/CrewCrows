// Who and what the desktop side trusts, in one place: pages, windows, senders
// of IPC messages, downloads and links. Every function answers a question;
// main.cjs does the work. Unknown or broken input is always "no".
//
// More rules: a VDO.Ninja address for a window (stageUrl.cjs), camera, mic and
// notifications (mediaPermissions.cjs), a screen recording (screenShare.cjs),
// local commands (commandApproval.cjs, repoApprovals.cjs).
const path = require("node:path");
const { fileURLToPath } = require("node:url");

/** Channels for the pop-out page. Every other channel is for the main page. */
const STAGE_SENDER_CHANNELS = new Set([
  "stage:isPinned",
  "stage:setPinned",
  "stage:close-window",
  "stage:event-forward",
]);

/** Permissions a page may ask about. A recording still needs the request. */
const CHECKABLE_PERMISSIONS = new Set([
  "media",
  "display-capture",
  "notifications",
]);

/** The file a file:// address points to, or null. */
function filePathOf(raw) {
  if (typeof raw !== "string" || !raw.startsWith("file://")) return null;
  try {
    return path.resolve(fileURLToPath(raw));
  } catch {
    return null;
  }
}

function hasOrigin(raw, origin) {
  if (typeof raw !== "string") return false;
  try {
    return new URL(raw).origin === origin;
  } catch {
    return false;
  }
}

/** Origin of a web address, or null: other schemes share the origin "null". */
function webOriginOf(raw) {
  try {
    const { origin, protocol } = new URL(raw);
    return protocol === "http:" || protocol === "https:" ? origin : null;
  } catch {
    return null;
  }
}

/** A live build on this computer (hotloadServer.cjs). */
function isLiveBuildUrl(raw) {
  try {
    const { protocol, hostname, pathname } = new URL(raw);
    return (
      protocol === "http:" &&
      hostname === "127.0.0.1" &&
      /^\/hot\/[a-f0-9]{32}(\/|$)/.test(pathname)
    );
  } catch {
    return false;
  }
}

/** The dev server to load instead of dist. Never in an installed app. */
function devUrlFor({ isPackaged, env }) {
  const url = env.CREW_DEV_URL;
  return !isPackaged && url && webOriginOf(url) ? url : "";
}

/** Links that may open in the owner's own browser or mail app. */
function mayOpenOutside(url) {
  return /^(https?|mailto):/i.test(url);
}

/**
 * `mainWindow` and `stageWindow` are functions: windows come and go.
 * `devUrl` is empty in every normal run.
 */
function createTrust({
  distDir,
  stagePage,
  devUrl,
  vdoOrigin,
  imageScheme,
  mainWindow,
  stageWindow,
}) {
  const appRoot = path.resolve(distDir);
  const stageFile = path.resolve(stagePage);
  const devOrigin = devUrl ? webOriginOf(devUrl) : null;

  const isAppFileUrl = (raw) => {
    const file = filePathOf(raw);
    return (
      file !== null &&
      (file === appRoot || file.startsWith(appRoot + path.sep))
    );
  };
  const isStagePageUrl = (raw) => filePathOf(raw) === stageFile;
  const isVdoOriginUrl = (raw) => hasOrigin(raw, vdoOrigin);
  const isDevOriginUrl = (raw) =>
    devOrigin !== null && hasOrigin(raw, devOrigin);
  const isOwnPage = (raw) => isAppFileUrl(raw) || isDevOriginUrl(raw);
  /** Pages that may ask for camera, mic, screen or notifications at all. */
  const isTrustedUrl = (raw) => isOwnPage(raw) || isVdoOriginUrl(raw);

  /** The window itself, or null when it is gone. */
  const alive = (win) => (win && !win.isDestroyed() ? win : null);

  /** Sent by the window's own page, not by a frame inside it. */
  const isSentBy = (win, event) =>
    Boolean(
      alive(win) &&
        event &&
        event.sender === win.webContents &&
        event.senderFrame &&
        event.senderFrame === win.webContents.mainFrame,
    );
  const fromMainWindow = (event) => isSentBy(mainWindow(), event);
  const fromStageWindow = (event) => isSentBy(stageWindow(), event);

  return {
    isVdoOriginUrl,
    isOwnPage,

    // Where each window may go.
    mayMainNavigate: isOwnPage,
    mayStageNavigate: isStagePageUrl,
    mayScreenNavigate: isVdoOriginUrl,
    /**
     * Where a page inside a frame may send itself. Not asked when Crew's own
     * page changes the frame. The owner's own preview address may go anywhere.
     */
    mayFrameNavigate: (from, to) =>
      isVdoOriginUrl(from) || isLiveBuildUrl(from)
        ? hasOrigin(to, webOriginOf(from))
        : true,

    isMainContents: (contents) => {
      const win = alive(mainWindow());
      return Boolean(win) && contents === win.webContents;
    },
    /** The windows that hold a call: the main one and the pop-out. */
    isCallContents: (contents) =>
      [mainWindow(), stageWindow()].some(
        (win) => alive(win) && contents === win.webContents,
      ),
    fromMainWindow,
    fromStageWindow,
    isTrustedIpcSender: (channel, event) =>
      STAGE_SENDER_CHANNELS.has(channel)
        ? fromStageWindow(event)
        : fromMainWindow(event),

    /** Only answers "could this page ask?". */
    mayCheckPermission: (permission, requestingOrigin, details) =>
      CHECKABLE_PERMISSIONS.has(permission) &&
      isTrustedUrl((details && details.requestingUrl) || requestingOrigin || ""),

    /**
     * Which page may use the owner's click: the hidden VDO guest for a live
     * share, Crew's own page for a still.
     */
    isShareFrame: (request, purpose) => {
      const { frame } = request;
      const win = alive(mainWindow());
      if (!frame || !win) return false;
      const main = win.webContents.mainFrame;
      if (purpose === "still") return frame === main;
      return (
        frame !== main &&
        frame.top === main &&
        isVdoOriginUrl(request.securityOrigin)
      );
    },

    mayDownload: (url) =>
      isVdoOriginUrl(url) ||
      url.startsWith("blob:") ||
      url.startsWith("data:") ||
      url.startsWith(`${imageScheme}://local/`) ||
      isAppFileUrl(url),
  };
}

module.exports = {
  createTrust,
  devUrlFor,
  mayOpenOutside,
  STAGE_SENDER_CHANNELS,
};
