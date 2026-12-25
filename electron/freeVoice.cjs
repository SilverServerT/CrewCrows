// Runs the helper process behind "Free voice": started at the first sentence,
// one request at a time, ended after a quiet while to give its memory back.
const IDLE_MS = 2 * 60_000;
const SPEAK_TIMEOUT_MS = 60_000;
const FAILED = "The free voice couldn't speak. Try again.";

function createFreeVoice({
  start, // () => child process with postMessage, on("message"|"exit"), kill
  idleMs = IDLE_MS,
  timeoutMs = SPEAK_TIMEOUT_MS,
}) {
  let child = null;
  let current = null; // { id, finish }
  let queue = Promise.resolve();
  let idleTimer = null;
  let nextId = 0;

  function stop() {
    clearTimeout(idleTimer);
    const old = child;
    child = null;
    old?.kill();
    current?.finish({ ok: false, error: FAILED });
  }

  function ensureChild() {
    if (child) return child;
    const started = start();
    child = started;
    started.on("message", (message) => {
      if (child !== started || !current || message?.id !== current.id) return;
      const ok = typeof message.audioBase64 === "string";
      current.finish(
        ok
          ? { ok: true, audioBase64: message.audioBase64 }
          : { ok: false, error: FAILED },
      );
      // After a failure the program may be in any state: start afresh.
      if (!ok) stop();
    });
    started.on("exit", () => {
      if (child === started) stop();
    });
    return started;
  }

  function speakNow(text, voice) {
    return new Promise((resolve) => {
      clearTimeout(idleTimer);
      const id = (nextId += 1);
      const timer = setTimeout(stop, timeoutMs);
      current = {
        id,
        finish: (result) => {
          clearTimeout(timer);
          current = null;
          idleTimer = setTimeout(stop, idleMs);
          idleTimer.unref?.();
          resolve(result);
        },
      };
      try {
        ensureChild().postMessage({ id, text, voice });
      } catch {
        stop();
      }
    });
  }

  function speak(text, voice) {
    const result = queue.then(() => speakNow(text, voice));
    queue = result;
    return result;
  }

  return { speak, stop };
}

module.exports = { createFreeVoice };
