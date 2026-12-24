/** Asks where to save each download; anything from an unknown place is cancelled. */
function createDownloadHandler({ isAllowedUrl, showSaveDialogSync, log }) {
  return (event, item) => {
    try {
      if (!isAllowedUrl(item.getURL())) {
        event.preventDefault();
        return;
      }
      const filename = item.getFilename();
      log(`[crew] download requested: ${filename}`);
      const savePath = showSaveDialogSync({
        defaultPath: filename,
        filters: [
          { name: "Images", extensions: ["jpg", "jpeg", "png", "webp", "gif"] },
          { name: "All Files", extensions: ["*"] },
        ],
      });
      if (!savePath) {
        event.preventDefault();
        return;
      }
      item.setSavePath(savePath);
    } catch {
      // A throwing download handler would surface as an uncaught
      // exception in the main process; cancel the download instead.
      event.preventDefault();
    }
  };
}

module.exports = { createDownloadHandler };
