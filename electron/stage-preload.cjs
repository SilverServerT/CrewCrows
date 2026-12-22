const { contextBridge, ipcRenderer } = require("electron");

function on(channel, handler) {
  // A non-function handler would otherwise stay attached and throw on
  // every event; refuse the subscription instead.
  if (typeof handler !== "function") return () => {};
  const listener = (_event, value) => handler(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("crewStage", {
  sendEvent: (payload) => ipcRenderer.send("stage:event-forward", payload),
  onCommand: (handler) => on("stage:command", handler),
  close: () => ipcRenderer.send("stage:close-window"),
  setPinned: (pinned) => ipcRenderer.invoke("stage:setPinned", Boolean(pinned)),
  isPinned: () => ipcRenderer.invoke("stage:isPinned"),
  onPinnedChanged: (handler) => on("stage:pinned-changed", handler),
});
