"use strict";

/**
 * Asks for one folder. The window belongs to the Crew window, so it opens on
 * top of it, and main keeps working while it is open. A blocking dialog froze
 * every other request, and could sit unseen behind the app.
 */
function createDirectoryPicker({ dialog, parentWindow }) {
  let open = false;
  /** The chosen folder, or null when closed or another window is open. */
  return async function pickDirectory(title) {
    if (open) return null;
    open = true;
    try {
      const options = { properties: ["openDirectory"], title };
      const parent = parentWindow();
      const result =
        parent && !parent.isDestroyed()
          ? await dialog.showOpenDialog(parent, options)
          : await dialog.showOpenDialog(options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    } finally {
      open = false;
    }
  };
}

module.exports = { createDirectoryPicker };
