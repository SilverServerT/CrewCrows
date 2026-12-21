const { ipcRenderer } = require("electron");

// Runs in every frame. Only theme the VDO.Ninja document itself —
// never our own app frame or the local stage page.
if (location.origin !== "https://vdo.ninja") {
  // Not a VDO frame: nothing to do.
} else {
  try {
    document.documentElement.dataset.crewPreload = "1";
  } catch {
    // Document not ready yet; diagnostics are best-effort.
  }

  let attempts = 0;

  function injectTheme(cssFromPush) {
    let css = cssFromPush || "";
    if (!css) {
      try {
        css = ipcRenderer.sendSync("vdo:getThemeCss") || "";
      } catch (err) {
        try {
          document.documentElement.dataset.crewThemeErr = String(err).slice(0, 80);
        } catch {
          // Ignore.
        }
        css = "";
      }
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
        setTimeout(() => injectTheme(), 300);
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

  ipcRenderer.on("vdo:theme-changed", (_event, css) => injectTheme(css));

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => injectTheme(), { once: true });
  } else {
    injectTheme();
  }
  window.addEventListener("load", () => injectTheme());
}
