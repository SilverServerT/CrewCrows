/**
 * Keeps a muted microphone silent inside our own VDO.Ninja guest page,
 * without reloading it.
 *
 * Two halves: a constant script that runs in the guest page, and a watch in
 * the app that installs it, waits for its confirmation on every page load and
 * reports when none comes.
 */

/**
 * Runs in the guest page through VDO.Ninja's iframe `eval` command. Constant:
 * never build it from room, peer or user text.
 *
 * Every way to hand audio to a connection (and getUserMedia) first registers
 * the track. The browser's own `enabled` switch of a registered track cannot
 * be turned on while muted; the value the page asked for is remembered and
 * applied on unmute. All of it is synchronous, so there is no moment in which
 * a track is live. Received audio is never registered. Connections that exist
 * before the install are found through the page's `session`; if that is gone,
 * the guard does not confirm.
 */
export const MIC_GUARD_SOURCE = `(function () {
  if (window.__crewMic) return;
  window.__crewMic = true;
  var muted = true, tested = false, tracks = new Map(), known = new Set(), wrapped = [];
  var enabled = Object.getOwnPropertyDescriptor(MediaStreamTrack.prototype, "enabled");
  function set(track, on) { enabled.set.call(track, on); }
  function connections() {
    var found = new Set(known);
    function add(pc) { if (pc instanceof RTCPeerConnection) found.add(pc); }
    [session.pcs, session.rpcs].forEach(function (list) {
      for (var id in list) { add(list[id]); if (list[id]) add(list[id].whep); }
    });
    add(session.whipOut);
    return found;
  }
  function received(track) {
    var hit = false;
    connections().forEach(function (pc) {
      pc.getReceivers().forEach(function (r) { if (r.track === track) hit = true; });
    });
    return hit;
  }
  function protect(track, wanted) {
    if (!track || track.kind !== "audio" || tracks.has(track) || received(track)) return;
    tracks.set(track, wanted === undefined ? enabled.get.call(track) : wanted);
    if (muted) set(track, false);
  }
  function scan() {
    known.forEach(function (pc) { if (pc.signalingState === "closed") known.delete(pc); });
    connections().forEach(function (pc) {
      pc.getSenders().forEach(function (s) { protect(s.track); });
    });
    [session.streamSrc, session.streamSrcClone].forEach(function (stream) {
      if (stream instanceof MediaStream) stream.getAudioTracks().forEach(function (t) { protect(t); });
    });
    tracks.forEach(function (wanted, track) {
      if (track.readyState === "ended") tracks.delete(track);
      else if (muted && enabled.get.call(track)) set(track, false);
    });
  }
  function setMuted(next) {
    muted = next;
    tracks.forEach(function (wanted, track) { set(track, wanted && !muted); });
  }
  function wrap(owner, name, make) {
    var own = make(owner[name]);
    owner[name] = own;
    wrapped.push(function () { return owner[name] === own; });
  }
  Object.defineProperty(MediaStreamTrack.prototype, "enabled", {
    configurable: true, enumerable: true,
    get: function () { return tracks.has(this) ? tracks.get(this) : enabled.get.call(this); },
    set: function (on) {
      if (!tracks.has(this)) return set(this, on);
      tracks.set(this, Boolean(on));
      set(this, Boolean(on) && !muted);
    }
  });
  var guarded = Object.getOwnPropertyDescriptor(MediaStreamTrack.prototype, "enabled").set;
  wrapped.push(function () {
    return Object.getOwnPropertyDescriptor(MediaStreamTrack.prototype, "enabled").set === guarded;
  });
  var peer = RTCPeerConnection.prototype;
  ["addTrack", "addTransceiver"].forEach(function (name) {
    wrap(peer, name, function (native) {
      return function (track) {
        known.add(this);
        if (track instanceof MediaStreamTrack) protect(track);
        return native.apply(this, arguments);
      };
    });
  });
  if (peer.addStream) wrap(peer, "addStream", function (native) {
    return function (stream) {
      known.add(this);
      if (stream) stream.getAudioTracks().forEach(function (t) { protect(t); });
      return native.apply(this, arguments);
    };
  });
  wrap(RTCRtpSender.prototype, "replaceTrack", function (native) {
    return function (track) { protect(track); return native.apply(this, arguments); };
  });
  wrap(MediaStreamTrack.prototype, "clone", function (native) {
    return function () {
      var copy = native.call(this);
      if (tracks.has(this)) protect(copy, tracks.get(this));
      return copy;
    };
  });
  wrap(MediaStream.prototype, "clone", function () {
    return function () {
      return new MediaStream(this.getTracks().map(function (t) { return t.clone(); }));
    };
  });
  wrap(MediaDevices.prototype, "getUserMedia", function (native) {
    return function () {
      return native.apply(this, arguments).then(function (stream) {
        stream.getAudioTracks().forEach(function (t) { protect(t); });
        return stream;
      });
    };
  });
  /** Try to get sound past the guard on a scratch connection. */
  function selfTest() {
    var before = muted, audio = new AudioContext(), pc = new RTCPeerConnection(), ok = false;
    function fresh() { return audio.createMediaStreamDestination().stream.getAudioTracks()[0]; }
    function live(track) { return enabled.get.call(track); }
    muted = true;
    try {
      var a = fresh(), b = fresh(), c = fresh();
      ok = live(a) && live(b) && live(c);
      var sender = pc.addTrack(a);
      a.enabled = true;
      sender.replaceTrack(b).catch(function () {});
      b.enabled = true;
      pc.addTransceiver(c);
      c.enabled = true;
      ok = ok && !live(a) && !live(b) && !live(c);
      [a, b, c].forEach(function (t) { t.stop(); tracks.delete(t); });
    } finally {
      muted = before;
      pc.close();
      known.delete(pc);
      audio.close();
    }
    return ok;
  }
  function verified() {
    if (!session.pcs || typeof session.pcs !== "object" || !session.rpcs || typeof session.rpcs !== "object") return false;
    if (!wrapped.every(function (intact) { return intact(); })) return false;
    if (!tested) tested = selfTest();
    if (!tested) return false;
    scan();
    var covered = true;
    connections().forEach(function (pc) {
      pc.getSenders().forEach(function (s) {
        var t = s.track;
        if (!t || t.kind !== "audio" || t.readyState === "ended") return;
        if (!tracks.has(t) ? !received(t) : muted && enabled.get.call(t)) covered = false;
      });
    });
    return covered;
  }
  window.addEventListener("message", function (e) {
    if (e.source !== window.parent || !e.data || typeof e.data !== "object") return;
    var wish = e.data.__crewMic;
    if (wish !== "mute" && wish !== "unmute") return;
    setMuted(wish === "mute");
    if (verified()) window.parent.postMessage({ __crewMic: "ready", load: e.data.load }, "*");
  });
  // Backup only: everything above already acts at once.
  setInterval(scan, 250);
})();`;

/** After a page has shown it is running, the guard must confirm in this time. */
export const GUARD_JOINED_TIMEOUT_MS = 8000;
/** Longer from the bare load event: VDO.Ninja may still be starting. */
export const GUARD_LOADED_TIMEOUT_MS = 20000;
export const GUARD_RETRY_MS = 250;

export type MicGuardWatch = {
  /** A new page is on its way. Its guard is not there yet. */
  pageChanging: () => void;
  /** The page's load event fired. */
  pageLoaded: () => void;
  /** The page joined the room, so its guard must be there soon. */
  pageJoined: () => void;
  /** The guest page confirmed its guard for this load. */
  confirm: (load: unknown) => void;
  /** Send the current mute state; call before the VDO `mic` command. */
  sync: () => void;
  dispose: () => void;
};

export function createMicGuardWatch(opts: {
  send: (message: Record<string, unknown>) => void;
  isMuted: () => boolean;
  /** Muted without a working guard: stop publishing the mic. */
  onUnprotected: () => void;
}): MicGuardWatch {
  let load = 0;
  let state: "waiting" | "ready" | "failed" = "waiting";
  let running = false;
  let deadlineAt = Infinity;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setInterval> | undefined;

  const sendState = () =>
    opts.send({ __crewMic: opts.isMuted() ? "mute" : "unmute", load });
  const attempt = () => {
    opts.send({ function: "eval", value: MIC_GUARD_SOURCE });
    sendState();
  };
  const stop = () => {
    clearTimeout(deadline);
    clearInterval(retry);
    deadlineAt = Infinity;
  };
  const start = () => {
    stop();
    load += 1;
    state = "waiting";
    attempt();
    retry = setInterval(attempt, GUARD_RETRY_MS);
  };
  const expire = () => {
    stop();
    state = "failed";
    if (opts.isMuted()) opts.onUnprotected();
  };
  const limit = (ms: number) => {
    const at = Date.now() + ms;
    if (at >= deadlineAt) return;
    clearTimeout(deadline);
    deadlineAt = at;
    deadline = setTimeout(expire, ms);
  };

  return {
    pageChanging: () => {
      running = false;
      start();
    },
    pageLoaded: () => {
      running = true;
      start();
      limit(GUARD_LOADED_TIMEOUT_MS);
    },
    pageJoined: () => {
      // Repeated joins must not keep pushing the deadline back.
      const waiting = running && state === "waiting" && deadlineAt !== Infinity;
      running = true;
      if (!waiting) start();
      limit(GUARD_JOINED_TIMEOUT_MS);
    },
    confirm: (confirmed) => {
      // Until the new page shows itself, the old one may still be answering.
      if (confirmed !== load || !running) return;
      stop();
      state = "ready";
    },
    sync: () => {
      sendState();
      if (state === "failed" && opts.isMuted()) opts.onUnprotected();
    },
    dispose: stop,
  };
}
