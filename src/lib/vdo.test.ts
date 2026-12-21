import { describe, expect, it } from "vitest";
import type { Channel } from "../config";
import {
  VDO_THEME_CSS,
  VdoPeerTracker,
  buildVdoUrl,
  createVdoBridgeForTransport,
  type VdoPeer,
} from "./vdo";

const video: Channel = { id: "general", name: "General", mode: "video" };
const voice: Channel = { id: "afk", name: "AFK", mode: "voice" };

describe("buildVdoUrl", () => {
  it("puts video channels on webcam with the channel as group", () => {
    const url = new URL(
      buildVdoUrl({ displayName: "Sam", channel: video }),
    );
    expect(url.origin).toBe("https://vdo.ninja");
    expect(url.searchParams.get("label")).toBe("Sam");
    expect(url.searchParams.get("group")).toBe("general");
    expect(url.searchParams.has("groupmode")).toBe(true);
    expect(url.searchParams.has("cleanoutput")).toBe(true);
    expect(url.searchParams.has("autostart")).toBe(true);
    expect(url.searchParams.has("webcam")).toBe(true);
    expect(url.searchParams.has("videodevice")).toBe(false);
  });

  it("injects the Crew theme via base64css", () => {
    const url = new URL(
      buildVdoUrl({ displayName: "Sam", channel: video }),
    );
    expect(url.searchParams.has("showlabels")).toBe(true);
    const encoded = url.searchParams.get("base64css") ?? "";
    expect(encoded.length).toBeGreaterThan(100);
    const decoded = atob(encoded);
    expect(decoded).toBe(VDO_THEME_CSS);
    expect(decoded).toContain(".video-label");
    expect(decoded).toContain("#3dba8c");
    expect(decoded).toContain("data-speaking");
  });

  it("forces camera off for voice channels", () => {
    const url = new URL(
      buildVdoUrl({ displayName: "Sam", channel: voice }),
    );
    expect(url.searchParams.get("group")).toBe("afk");
    expect(url.searchParams.get("videodevice")).toBe("0");
    expect(url.searchParams.has("webcam")).toBe(false);
  });
});

describe("VdoPeerTracker", () => {
  it("tracks peers by UUID across view/push directions and labels", () => {
    const seen: VdoPeer[][] = [];
    const tracker = new VdoPeerTracker({ onPeers: (p) => seen.push(p) });

    tracker.handle({
      action: "view-connection",
      value: true,
      UUID: "u1",
      streamID: "s1",
    });
    tracker.handle({
      action: "view-connection-info",
      value: { label: "Alex" },
      UUID: "u1",
      streamID: "s1",
    });
    tracker.handle({ action: "push-connection", value: true, UUID: "u1" });

    expect(seen.at(-1)).toEqual([
      { uuid: "u1", streamID: "s1", label: "Alex" },
    ]);

    // Still present while one direction remains up.
    tracker.handle({ action: "view-connection", value: false, UUID: "u1" });
    expect(seen.at(-1)).toHaveLength(1);

    // Gone once both directions close.
    tracker.handle({ action: "push-connection", value: false, UUID: "u1" });
    expect(seen.at(-1)).toEqual([]);
  });

  it("fires onJoinedRoom for joined-room-complete", () => {
    let joined = false;
    const tracker = new VdoPeerTracker({
      onJoinedRoom: () => {
        joined = true;
      },
    });
    tracker.handle({ action: "joined-room-complete" });
    expect(joined).toBe(true);
  });

  it("ignores payloads without an action or UUID", () => {
    const seen: VdoPeer[][] = [];
    const tracker = new VdoPeerTracker({ onPeers: (p) => seen.push(p) });
    tracker.handle({});
    tracker.handle({ action: "view-connection", value: true });
    expect(seen).toEqual([]);
  });
});

describe("createVdoBridgeForTransport (pop-out stage path)", () => {
  it("sends current-API mic/camera/close commands", () => {
    const sent: Record<string, unknown>[] = [];
    const bridge = createVdoBridgeForTransport({
      send: (m) => sent.push(m),
      subscribe: () => () => {},
    });

    bridge.setMicMuted(true);
    bridge.setMicMuted(false);
    bridge.toggleMic();
    bridge.setCamera(false);
    bridge.hangup();

    expect(sent).toEqual([
      { mic: false },
      { mic: true },
      { mic: "toggle" },
      { camera: false },
      { close: true },
    ]);
  });
});
