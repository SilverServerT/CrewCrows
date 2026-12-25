import { describe, expect, it } from "vitest";
import type { Channel } from "../config";
import { guestUrl, type GuestSettings } from "./guestUrl";
import { buildVdoUrl, DEFAULT_AUDIO_FILTERS } from "./vdo";

const room = (mode: Channel["mode"]): Channel => ({ id: "r1", name: "Room", mode });
const settings = (mode: Channel["mode"]): GuestSettings => ({
  displayName: "Ann",
  channel: room(mode),
  room: "qa-room",
  password: "qa-pass",
  accent: "green",
  light: true,
  layout: "stack",
  cameraStack: mode === "video",
  audioDevice: "mic-1",
  audioFilters: { ...DEFAULT_AUDIO_FILTERS, noiseGate: true },
  aspectRatio: "16:9",
  faceCrop: true,
  quality: "1080p" as GuestSettings["quality"],
});
const modes: Channel["mode"][] = ["video", "voice", "idle", "code"];
const publishing = [false, true].flatMap((micEnabled) =>
  [false, true].map((camEnabled) => ({ micEnabled, camEnabled, videoDevice: "cam-1" })),
);

describe("guestUrl", () => {
  it.each(modes)("gives the address the shell built by hand (%s)", (mode) => {
    for (const publish of publishing) {
      const byHand = { ...settings(mode), ...publish, startMuted: true };
      expect(guestUrl(settings(mode), publish)).toBe(buildVdoUrl(byHand));
      expect(guestUrl(settings(mode), publish, { popped: true })).toBe(
        buildVdoUrl({ ...byHand, receiverScale: 100 }),
      );
    }
  });

  it("starts muted, also when a caller sneaks in another value", () => {
    const sneaky = { ...settings("video"), startMuted: false } as GuestSettings;
    const publish = { micEnabled: true, camEnabled: true, videoDevice: undefined };
    for (const popped of [false, true]) {
      expect(guestUrl(sneaky, publish, { popped })).toBe(
        guestUrl(settings("video"), publish, { popped }),
      );
      expect(new URL(guestUrl(sneaky, publish, { popped })).searchParams.has("mute")).toBe(true);
    }
  });
});
