const { ipcRenderer } = require("electron");

// Runs in every frame (including the cross-origin VDO.Ninja iframe).
// Fetches the current theme CSS from the main process and injects it
// as a <style> element so the desktop app themes VDO without sending
// the CSS through the URL (&base64css=) at all.
try {
  document.documentElement.dataset.crewPreload = "1";
} catch {
  // Document not ready yet; diagnostics are best-effort.
}

let attempts = 0;

function injectTheme() {
  let css = "";
  try {
    css = ipcRenderer.sendSync("vdo:getThemeCss") || "";
  } catch (err) {
    try {
      document.documentElement.dataset.crewThemeErr = String(err).slice(0, 80);
    } catch {
      // Ignore.
    }
    return;
  }
  try {
    document.documentElement.dataset.crewThemeLen = String(css.length);
  } catch {
    // Ignore.
  }
  if (!css) {
    // Theme is sent by the app renderer shortly after startup; retry
    // briefly instead of giving up on this frame.
    if (attempts < 100) {
      attempts += 1;
      setTimeout(injectTheme, 300);
    }
    return;
  }
  attempts = 0;
  let style = document.getElementById("crew-theme");
  if (!style) {
    style = document.createElement("style");
    style.id = "crew-theme";
    (document.head || document.documentElement).appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", injectTheme, { once: true });
} else {
  injectTheme();
}
window.addEventListener("load", injectTheme);
