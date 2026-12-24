import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { synthesizeReadySpeech } from "../lib/tts";
import { useChatTts } from "./useChatTts";

vi.mock("../lib/tts", () => ({ synthesizeReadySpeech: vi.fn() }));

class FakeAudio {
  static last: FakeAudio | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  play = vi.fn(async () => {});
  pause = vi.fn();
  constructor() {
    FakeAudio.last = this;
  }
}

function hook() {
  let captured: ReturnType<typeof useChatTts> | undefined;
  function Probe() {
    captured = useChatTts();
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return captured!;
}

const playing = async () => {
  await vi.waitFor(() => expect(FakeAudio.last?.play).toHaveBeenCalled());
  return FakeAudio.last!;
};

beforeEach(() => {
  FakeAudio.last = null;
  vi.stubGlobal("Audio", FakeAudio);
  vi.mocked(synthesizeReadySpeech).mockResolvedValue({
    ok: true,
    audioBase64: "bXAz",
    connection: {} as never,
  });
});
afterEach(() => void vi.unstubAllGlobals());

describe("useChatTts results", () => {
  it("reports speech that ended as played", async () => {
    const result = hook().speakAuto("hi");
    (await playing()).onended?.();
    await expect(result).resolves.toEqual({ ok: true });
  });

  it("reports speech stopped before any sound as unheard", async () => {
    const tts = hook();
    const result = tts.speakAuto("hi");
    tts.stopSpeaking();
    await expect(result).resolves.toEqual({ ok: true, stopped: "unheard" });
    expect(FakeAudio.last).toBeNull();
  });

  it("reports speech stopped while playing as cut", async () => {
    const tts = hook();
    const result = tts.speakAuto("hi");
    await playing();
    await Promise.resolve();
    tts.stopSpeaking();
    await expect(result).resolves.toEqual({ ok: true, stopped: "cut" });
  });

  it("reports audio that breaks while playing as failed", async () => {
    const result = hook().speakAuto("hi");
    (await playing()).onerror?.();
    await expect(result).resolves.toEqual({
      ok: false,
      error: "Couldn't play the audio.",
    });
  });
});
