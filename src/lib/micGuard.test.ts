import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMicGuardWatch,
  GUARD_JOINED_TIMEOUT_MS,
  GUARD_LOADED_TIMEOUT_MS,
  MIC_GUARD_SOURCE,
} from "./micGuard";

/** Just enough of a browser page to run the real script. */
function makePage(overrides: Record<string, unknown> = {}) {
  class MediaStreamTrack {
    kind: string;
    readyState = "live";
    on = true;
    constructor(kind = "audio") { this.kind = kind; }
    get enabled() { return this.on; }
    set enabled(v: boolean) { this.on = v; }
    clone() { const c = new MediaStreamTrack(this.kind); c.on = this.on; return c; }
    stop() { this.readyState = "ended"; }
  }
  class MediaStream {
    list: MediaStreamTrack[];
    constructor(list: MediaStreamTrack[] = []) { this.list = list; }
    getTracks() { return this.list; }
    getAudioTracks() { return this.list.filter((t) => t.kind === "audio"); }
    clone() { return new MediaStream(this.list.map((t) => t.clone())); }
  }
  class RTCRtpSender {
    track: MediaStreamTrack | null;
    constructor(track: MediaStreamTrack | null) { this.track = track; }
    async replaceTrack(track: MediaStreamTrack | null) { this.track = track; }
  }
  class RTCPeerConnection {
    signalingState = "stable";
    senders: RTCRtpSender[] = [];
    receivers: { track: MediaStreamTrack }[] = [];
    getSenders() { return this.senders; }
    getReceivers() { return this.receivers; }
    addTrack(track: MediaStreamTrack) {
      const sender = new RTCRtpSender(track);
      this.senders.push(sender);
      return sender;
    }
    addTransceiver(track: MediaStreamTrack) { return { sender: this.addTrack(track) }; }
    close() { this.signalingState = "closed"; }
  }
  class MediaDevices {
    async getUserMedia() { return new MediaStream([new MediaStreamTrack()]); }
  }
  class AudioContext {
    createMediaStreamDestination() {
      return { stream: new MediaStream([new MediaStreamTrack()]) };
    }
    close() {}
  }
  const posted: Record<string, unknown>[] = [];
  const parent = { postMessage: (m: Record<string, unknown>) => posted.push(m) };
  let listener: (e: unknown) => void = () => {};
  const window = {
    parent,
    addEventListener: (_: string, fn: typeof listener) => { listener = fn; },
  };
  let backup = () => {};
  const session: Record<string, unknown> = { pcs: {}, rpcs: {} };
  const scope: Record<string, unknown> = {
    window, session, MediaStreamTrack, MediaStream, RTCRtpSender,
    RTCPeerConnection, MediaDevices, AudioContext,
    setInterval: (fn: () => void) => { backup = fn; },
    ...overrides,
  };
  return {
    MediaStreamTrack, MediaStream, RTCPeerConnection, MediaDevices, session, posted,
    run: () => new Function(...Object.keys(scope), MIC_GUARD_SOURCE)(...Object.values(scope)),
    tell: (wish: string, load = 1, source: unknown = parent) =>
      listener({ source, data: { __crewMic: wish, load } }),
    backup: () => backup(),
  };
}

describe("mute guard script", () => {
  it("is constant text", () => {
    expect(MIC_GUARD_SOURCE).not.toContain("${");
  });

  it("keeps every attached track off while muted, then restores it", async () => {
    const page = makePage();
    page.run();
    page.tell("mute", 7);
    expect(page.posted).toEqual([{ __crewMic: "ready", load: 7 }]);
    const pc = new page.RTCPeerConnection();
    const [a, b, c] = [1, 2, 3].map(() => new page.MediaStreamTrack());
    const sender = pc.addTrack(a);
    expect(a.on).toBe(false);
    a.enabled = true;
    expect(a.on).toBe(false);
    void sender.replaceTrack(b);
    expect(b.on).toBe(false);
    pc.addTransceiver(c);
    expect(c.on).toBe(false);
    const [captured] = (await new page.MediaDevices().getUserMedia()).getAudioTracks();
    expect(captured.on).toBe(false);
    page.tell("unmute");
    expect([a.on, b.on, c.on, captured.on]).toEqual([true, true, true, true]);
    page.tell("mute");
    expect([a.on, b.on, c.on, captured.on]).toEqual([false, false, false, false]);
  });

  it("covers connections that exist before it is installed", () => {
    const page = makePage();
    const pc = new page.RTCPeerConnection();
    const old = new page.MediaStreamTrack();
    pc.addTrack(old);
    page.session.pcs = { someone: pc };
    page.run();
    page.tell("mute");
    expect(old.on).toBe(false);
    old.enabled = true;
    expect(old.on).toBe(false);
    expect(page.posted).toHaveLength(1);
  });

  it("carries the wanted state over to copies", () => {
    const page = makePage();
    page.run();
    page.tell("mute");
    const track = new page.MediaStreamTrack();
    new page.RTCPeerConnection().addTrack(track);
    const [copy] = new page.MediaStream([track]).clone().getAudioTracks();
    expect(copy.on).toBe(false);
    page.tell("unmute");
    expect(copy.on).toBe(true);
  });

  it("never touches video or received audio", () => {
    const page = makePage();
    const pc = new page.RTCPeerConnection();
    const heard = new page.MediaStreamTrack();
    const video = new page.MediaStreamTrack("video");
    pc.receivers.push({ track: heard });
    page.session.rpcs = { someone: pc };
    page.run();
    pc.addTrack(video);
    pc.addTrack(heard);
    page.tell("mute");
    page.backup();
    expect([heard.on, video.on]).toEqual([true, true]);
  });

  it("obeys only the app around the page", () => {
    const page = makePage();
    page.run();
    page.tell("mute");
    const track = new page.MediaStreamTrack();
    new page.RTCPeerConnection().addTrack(track);
    page.tell("unmute", 1, {});
    expect(track.on).toBe(false);
  });

  it("does not confirm when it cannot cover the page", () => {
    const renamed = makePage();
    delete renamed.session.pcs;
    renamed.run();
    renamed.tell("mute");
    expect(renamed.posted).toEqual([]);

    const replaced = makePage();
    replaced.run();
    replaced.RTCPeerConnection.prototype.addTrack = function () {
      throw new Error("not ours");
    };
    replaced.tell("mute");
    expect(replaced.posted).toEqual([]);
  });
});

describe("mute guard watch", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function setup(muted = true) {
    const state = { muted };
    const sent: Record<string, unknown>[] = [];
    const onUnprotected = vi.fn();
    const watch = createMicGuardWatch({
      send: (m) => { sent.push(m); }, isMuted: () => state.muted, onUnprotected,
    });
    const load = () => sent.at(-1)?.load;
    return { state, sent, onUnprotected, watch, load };
  }

  it("retries until the page confirms, then stays quiet", () => {
    const { sent, watch, load, onUnprotected } = setup();
    watch.pageLoaded();
    vi.advanceTimersByTime(1000);
    expect(sent.filter((m) => m.function === "eval").length).toBeGreaterThan(3);
    watch.confirm(load());
    const count = sent.length;
    vi.advanceTimersByTime(60000);
    expect(sent).toHaveLength(count);
    expect(onUnprotected).not.toHaveBeenCalled();
  });

  it("reports a muted mic when a loaded page never confirms", () => {
    const { watch, onUnprotected } = setup();
    watch.pageLoaded();
    watch.pageJoined();
    vi.advanceTimersByTime(GUARD_JOINED_TIMEOUT_MS / 2);
    watch.pageJoined(); // must not push the deadline back
    expect(onUnprotected).not.toHaveBeenCalled();
    vi.advanceTimersByTime(GUARD_JOINED_TIMEOUT_MS / 2);
    expect(onUnprotected).toHaveBeenCalledTimes(1);
  });

  it("reports it even if the page never says it joined", () => {
    const { watch, onUnprotected } = setup();
    watch.pageLoaded();
    vi.advanceTimersByTime(GUARD_LOADED_TIMEOUT_MS);
    expect(onUnprotected).toHaveBeenCalledTimes(1);
  });

  it("does not count the time a page needs to load", () => {
    const { watch, onUnprotected } = setup();
    watch.pageChanging();
    vi.advanceTimersByTime(60000);
    expect(onUnprotected).not.toHaveBeenCalled();
  });

  it("waits when mute is pressed before the guard had its time", () => {
    const { state, watch, load, onUnprotected } = setup(false);
    watch.pageLoaded();
    state.muted = true;
    watch.sync();
    expect(onUnprotected).not.toHaveBeenCalled();
    watch.confirm(load());
    vi.advanceTimersByTime(60000);
    expect(onUnprotected).not.toHaveBeenCalled();
  });

  it("leaves a live mic alone and reports as soon as it is muted", () => {
    const { state, watch, onUnprotected } = setup(false);
    watch.pageJoined();
    vi.advanceTimersByTime(GUARD_JOINED_TIMEOUT_MS);
    expect(onUnprotected).not.toHaveBeenCalled();
    state.muted = true;
    watch.sync();
    expect(onUnprotected).toHaveBeenCalledTimes(1);
  });

  it("ignores a confirmation from an earlier page", () => {
    const { watch, load, onUnprotected } = setup();
    watch.pageChanging();
    watch.confirm(load()); // the old page is still answering
    const old = load();
    watch.pageLoaded();
    watch.confirm(old);
    vi.advanceTimersByTime(GUARD_LOADED_TIMEOUT_MS);
    expect(onUnprotected).toHaveBeenCalledTimes(1);
  });
});
