// Preload for the hidden fake guest: replace camera capture with VDO.Ninja's
// own sample clip (media/fakesteve.webm) published as a MediaStream.
(() => {
  const md = navigator.mediaDevices;
  if (!md || typeof md.getUserMedia !== "function") return;
  const nativeGum = md.getUserMedia.bind(md);
  let steveStream = null;
  let steveReady = null;

  async function ensureSteve() {
    if (steveStream) return steveStream;
    if (steveReady) return steveReady;
    steveReady = (async () => {
      const video = document.createElement("video");
      video.crossOrigin = "anonymous";
      video.src = "https://vdo.ninja/media/fakesteve.webm";
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.style.cssText = "position:fixed;left:-9999px;top:0;width:16px;height:16px;opacity:0;pointer-events:none";
      (document.body || document.documentElement).appendChild(video);
      await new Promise((resolve, reject) => {
        video.onloadeddata = () => resolve();
        video.onerror = () => reject(new Error("fakesteve.webm failed to load"));
        video.load();
      });
      await video.play();
      steveStream = typeof video.captureStream === "function"
        ? video.captureStream(30)
        : video.mozCaptureStream();
      return steveStream;
    })();
    return steveReady;
  }

  md.getUserMedia = async (constraints = {}) => {
    const wantsVideo = !constraints || constraints.video !== false;
    if (!wantsVideo) return nativeGum(constraints);
    try {
      const base = await ensureSteve();
      const out = new MediaStream(base.getVideoTracks());
      if (constraints && constraints.audio) {
        try {
          const ctx = new AudioContext();
          const dest = ctx.createMediaStreamDestination();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          gain.gain.value = 0;
          osc.connect(gain).connect(dest);
          osc.start();
          for (const t of dest.stream.getAudioTracks()) out.addTrack(t);
        } catch {}
      }
      return out;
    } catch (err) {
      console.warn("fake-guest steve capture failed, falling back", err);
      return nativeGum(constraints);
    }
  };
})();
