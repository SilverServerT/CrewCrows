// Pictures in chat, the clipboard and system notifications.
const fs = require("node:fs");
const { app, clipboard, dialog, Notification } = require("electron");
const chatImageStore = require("../chatImageStore.cjs");
const { createPictureLoader } = require("../pictureLink.cjs");

function registerMediaIpc({ ipcHandle, getMainWindow, focusMainWindow }) {
  ipcHandle("chat-image:save", (_event, dataUrl) =>
    chatImageStore.saveChatImage(app.getPath("userData"), dataUrl),
  );
  ipcHandle("chat-image:prune", (_event, refs) =>
    chatImageStore.pruneChatImages(app.getPath("userData"), refs),
  );
  // A picture linked in chat, on this viewer's click only (pictureLink.cjs).
  const loadPicture = createPictureLoader();
  ipcHandle("picture-link:load", (_event, url) => loadPicture(url));
  // Image "Download": one native Save dialog from main, then write the
  // validated bytes directly. Avoids anchor-download paths (which opened
  // duplicate save dialogs through will-download) and keeps the dialog
  // bound to our window.
  ipcHandle("image:save-as", async (_event, args) => {
    const prepared = chatImageStore.prepareImageDownload(
      args && typeof args.dataUrl === "string" ? args.dataUrl : "",
      args && typeof args.name === "string" ? args.name : "",
    );
    if (!prepared.ok) return { ok: false, error: prepared.error };
    let result;
    try {
      const mainWindow = getMainWindow();
      const owner =
        mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      result = await dialog.showSaveDialog(owner, {
        defaultPath: prepared.filename,
        filters: [
          { name: "Images", extensions: ["jpg", "jpeg", "png", "webp", "gif"] },
          { name: "All Files", extensions: ["*"] },
        ],
      });
    } catch {
      return { ok: false, error: "Couldn't open the save dialog." };
    }
    if (!result || result.canceled || !result.filePath) {
      return { ok: false, canceled: true };
    }
    try {
      await fs.promises.writeFile(result.filePath, prepared.buf);
      return { ok: true };
    } catch {
      return { ok: false, error: "Couldn't save the image." };
    }
  });

  // Native clipboard write for renderer copy buttons (file:// pages often
  // deny navigator.clipboard without a trusted gesture).
  ipcHandle("clipboard:write", (_event, text) => {
    if (typeof text !== "string" || text.length > 65536) return false;
    try {
      clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  });
  ipcHandle("notify", (_event, opts) => {
    try {
      const n = new Notification({
        title: String(opts?.title || "CrewCrows"),
        body: opts?.body ? String(opts.body) : undefined,
      });
      n.on("click", () => focusMainWindow());
      n.show();
    } catch {
      // Notifications are best-effort.
    }
  });
}

module.exports = { registerMediaIpc };
