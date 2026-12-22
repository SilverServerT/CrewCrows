import { describe, expect, it } from "vitest";
import { decideMediaPublish } from "./mediaCaps";

describe("decideMediaPublish", () => {
  it("video: allows cam below the 4-camera cap", () => {
    const d = decideMediaPublish({ mode: "video", presenceCount: 3 });
    expect(d.allowCam).toBe(true);
    expect(d.allowMic).toBe(true);
    expect(d.reason).toBe("ok");
    expect(d.others).toBe(3);
  });

  it("video: blocks cam at 4 others but still allows mic (audio-only)", () => {
    const d = decideMediaPublish({ mode: "video", presenceCount: 4 });
    expect(d.allowCam).toBe(false);
    expect(d.allowMic).toBe(true);
    expect(d.reason).toBe("video-cam-cap");
  });

  it("video: blocks mic at the 6-publisher hard cap", () => {
    const d = decideMediaPublish({ mode: "video", presenceCount: 6 });
    expect(d.allowCam).toBe(false);
    expect(d.allowMic).toBe(false);
    expect(d.reason).toBe("video-cam-cap");
    const almost = decideMediaPublish({ mode: "video", presenceCount: 5 });
    expect(almost.allowMic).toBe(true);
  });

  it("video: self already publishing does not consume an extra seat", () => {
    // Presence includes our own stream; 4 total with us publishing = 3 others.
    const d = decideMediaPublish({
      mode: "video",
      presenceCount: 4,
      selfPublishing: true,
    });
    expect(d.others).toBe(3);
    expect(d.allowCam).toBe(true);
    // Already-streaming clients keep their mic even at the hard cap.
    const atCap = decideMediaPublish({
      mode: "video",
      presenceCount: 6,
      selfPublishing: true,
    });
    expect(atCap.allowMic).toBe(true);
    expect(atCap.allowCam).toBe(false);
  });

  it("voice: cam blocks at 12 others, mic at 24", () => {
    expect(
      decideMediaPublish({ mode: "voice", presenceCount: 11 }).allowCam,
    ).toBe(true);
    const camCap = decideMediaPublish({ mode: "voice", presenceCount: 12 });
    expect(camCap.allowCam).toBe(false);
    expect(camCap.allowMic).toBe(true);
    expect(camCap.reason).toBe("voice-cam-cap");
    const hard = decideMediaPublish({ mode: "voice", presenceCount: 24 });
    expect(hard.allowMic).toBe(false);
    expect(hard.reason).toBe("voice-cam-cap");
  });

  it("idle: never publishes", () => {
    const d = decideMediaPublish({ mode: "idle", presenceCount: 0 });
    expect(d.allowCam).toBe(false);
    expect(d.allowMic).toBe(false);
    expect(d.reason).toBe("idle");
  });

  it("code: uses voice-grade caps, not video caps", () => {
    // 4 others would block a video camera; code allows up to 12.
    expect(
      decideMediaPublish({ mode: "code", presenceCount: 4 }).allowCam,
    ).toBe(true);
    const camCap = decideMediaPublish({ mode: "code", presenceCount: 12 });
    expect(camCap.allowCam).toBe(false);
    expect(camCap.reason).toBe("voice-cam-cap");
  });

  it("unknown presence count fails open", () => {
    for (const presenceCount of [null, undefined, Number.NaN, -1]) {
      const d = decideMediaPublish({ mode: "video", presenceCount });
      expect(d.allowCam).toBe(true);
      expect(d.allowMic).toBe(true);
      expect(d.reason).toBe("unknown-count");
      expect(d.others).toBeNull();
    }
  });
});
