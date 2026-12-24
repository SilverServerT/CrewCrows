import { describe, expect, it } from "vitest";
import {
  decideMediaPublish,
  joinNoticeFor,
  mediaNoticeFor,
} from "./mediaCaps";

describe("decideMediaPublish", () => {
  it("video: allows cam below the 4-camera cap", () => {
    // Presence includes our own guest stream: 3 total = 2 others.
    const d = decideMediaPublish({ mode: "video", presenceCount: 3 });
    expect(d.allowCam).toBe(true);
    expect(d.allowMic).toBe(true);
    expect(d.reason).toBe("ok");
    expect(d.others).toBe(2);
  });

  it("video: blocks cam at 4 others but still allows mic (audio-only)", () => {
    const d = decideMediaPublish({ mode: "video", presenceCount: 5 });
    expect(d.allowCam).toBe(false);
    expect(d.allowMic).toBe(true);
    expect(d.reason).toBe("video-cam-cap");
  });

  it("video: director video count overrides the stream approximation", () => {
    // 5 streams (4 others) but only 3 cameras among them: cam allowed.
    const d = decideMediaPublish({
      mode: "video",
      presenceCount: 5,
      otherVideoCount: 3,
    });
    expect(d.allowCam).toBe(true);
    expect(d.allowMic).toBe(true);
    expect(d.reason).toBe("ok");
    expect(d.otherVideoCount).toBe(3);
  });

  it("video: director video count blocks at 4 other cameras", () => {
    const d = decideMediaPublish({
      mode: "video",
      presenceCount: 5,
      otherVideoCount: 4,
    });
    expect(d.allowCam).toBe(false);
    expect(d.allowMic).toBe(true);
    expect(d.reason).toBe("video-cam-cap");
  });

  it("voice: director video count overrides presence for the cam cap", () => {
    const d = decideMediaPublish({
      mode: "voice",
      presenceCount: 20,
      otherVideoCount: 3,
    });
    expect(d.allowCam).toBe(true);
    expect(d.reason).toBe("ok");
  });

  it("video: blocks mic at the 6-publisher hard cap", () => {
    const d = decideMediaPublish({ mode: "video", presenceCount: 7 });
    expect(d.allowCam).toBe(false);
    expect(d.allowMic).toBe(false);
    expect(d.reason).toBe("video-cam-cap");
    const almost = decideMediaPublish({ mode: "video", presenceCount: 6 });
    expect(almost.allowMic).toBe(true);
  });

  it("video: self guest stream never counts against itself", () => {
    // Rig-verified: cam-off self still enumerates in presence, so a
    // 4th peer joining 3 live cameras must be allowed (others=3).
    const d = decideMediaPublish({ mode: "video", presenceCount: 4 });
    expect(d.others).toBe(3);
    expect(d.allowCam).toBe(true);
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
      decideMediaPublish({ mode: "voice", presenceCount: 12 }).allowCam,
    ).toBe(true);
    const camCap = decideMediaPublish({ mode: "voice", presenceCount: 13 });
    expect(camCap.allowCam).toBe(false);
    expect(camCap.allowMic).toBe(true);
    expect(camCap.reason).toBe("voice-cam-cap");
    const hard = decideMediaPublish({ mode: "voice", presenceCount: 25 });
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
    const camCap = decideMediaPublish({ mode: "code", presenceCount: 13 });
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

describe("decideMediaPublish join-time selfIncluded", () => {
  it("does not subtract a self stream before joining the target group", () => {
    const beforeJoin = decideMediaPublish({
      mode: "video",
      presenceCount: 6,
      selfIncluded: false,
    });
    expect(beforeJoin.others).toBe(6);
    expect(beforeJoin.allowMic).toBe(false);
    expect(beforeJoin.allowCam).toBe(false);
    const atCamCap = decideMediaPublish({
      mode: "video",
      presenceCount: 4,
      selfIncluded: false,
    });
    expect(atCamCap.allowCam).toBe(false);
  });
});

describe("media cap notices", () => {
  it("tells someone who joins a full room that they are muted without camera", () => {
    expect(joinNoticeFor("video-cam-cap")).toBe(
      "4-camera limit — you joined without a camera and are muted.",
    );
    expect(joinNoticeFor("voice-cam-cap")).toBe(
      "12-camera limit — you joined without a camera and are muted.",
    );
  });

  it("says nothing on join while there is room", () => {
    expect(joinNoticeFor("ok")).toBeNull();
    expect(joinNoticeFor("unknown-count")).toBeNull();
    expect(joinNoticeFor("idle")).toBeNull();
  });

  it("does not promise a live mic when the camera is refused", () => {
    expect(mediaNoticeFor("video-cam-cap")).toBe(
      "4-camera limit — your camera stays off.",
    );
    expect(mediaNoticeFor("voice-cam-cap")).toBe(
      "12-camera limit — your camera stays off.",
    );
  });
});
