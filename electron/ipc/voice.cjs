const path = require("node:path");
const { createFreeVoice } = require("../freeVoice.cjs");
const { createFreeVoiceFiles, isFreeVoiceId } = require("../freeVoiceFiles.cjs");

const MAX_TEXT = 1000;
const NOT_INSTALLED =
  "Download the free voice first: Settings → Connections → Free voice.";

/** "Free voice": speech made on this computer. Only `voice:download` uses the internet. */
function registerVoiceIpc({ ipcHandle, userDataDir, fetchFn, startWorker, files }) {
  const dir = () => path.join(userDataDir(), "free-voice");
  const store = createFreeVoiceFiles({ dir, fetchFn, ...(files ? { files } : {}) });
  const engine = createFreeVoice({ start: () => startWorker(dir()) });

  ipcHandle("voice:status", () => store.status());
  ipcHandle("voice:download", () => store.download());
  ipcHandle("voice:remove", async () => {
    engine.stop();
    try {
      await store.remove();
      return { ok: true };
    } catch {
      return { ok: false, error: "The voice files couldn't be deleted." };
    }
  });
  ipcHandle("voice:speak", (_event, args) => {
    const text = typeof args?.text === "string" ? args.text.trim() : "";
    if (!text || text.length > MAX_TEXT || !isFreeVoiceId(args.voice)) {
      return { ok: false, error: "The free voice can't speak that." };
    }
    if (!store.installed()) return { ok: false, error: NOT_INSTALLED };
    return engine.speak(text, args.voice);
  });

  return { stop: engine.stop };
}

module.exports = { registerVoiceIpc };
