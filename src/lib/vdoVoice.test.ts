import { describe, expect, it, vi } from "vitest";
import {
  AgentVoicePublisher,
  type PublicSpeechTarget,
  type VdoVoiceSdkLike,
} from "./vdoVoice";

const target: PublicSpeechTarget = {
  room: "crew-room",
  password: "crew-pass",
  channelId: "general",
  agentName: "Ollama",
};

function setupSdk() {
  const sdk: VdoVoiceSdkLike & { _pendingInfo?: Record<string, unknown> } = {
    _pendingInfo: {},
    connect: vi.fn(async () => {}),
    joinRoom: vi.fn(async () => {}),
    publish: vi.fn(async () => "crewvoice_test"),
    stopPublishing: vi.fn(),
    leaveRoom: vi.fn(),
    disconnect: vi.fn(async () => {}),
  };
  return sdk;
}

function setupAudio() {
  const source = {
    buffer: null as AudioBuffer | null,
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  };
  const destination = { stream: {} as MediaStream };
  const ctx = {
    resume: vi.fn(async () => {}),
    createMediaStreamDestination: vi.fn(() => destination),
    decodeAudioData: vi.fn(async () => ({ duration: 1 }) as AudioBuffer),
    createBufferSource: vi.fn(() => source),
    close: vi.fn(async () => {}),
  };
  return { ctx, source, destination };
}

describe("AgentVoicePublisher", () => {
  it("joins the room, seeds initial_group, and publishes a labelled audio stream", async () => {
    const sdk = setupSdk();
    const audio = setupAudio();
    let publishedGroup: unknown;
    let publishedLabel: string | undefined;
    sdk.publish = vi.fn(async (_stream, options) => {
      publishedGroup = sdk._pendingInfo?.initial_group;
      publishedLabel = options.label;
      return "crewvoice_test";
    });
    const publisher = new AgentVoicePublisher({
      createSdk: async (options) => {
        sdk._pendingInfo = {
          ...(sdk._pendingInfo ?? {}),
          salt: options.salt,
          initial_group: undefined,
        };
        return sdk;
      },
      createAudioContext: () => audio.ctx as unknown as AudioContext,
      synthesize: async () => ({
        ok: true,
        audioBase64: btoa("mp3"),
        connection: {} as never,
      }),
    });

    const result = await publisher.speak(target, "hello room");

    expect(result).toEqual({ ok: true });
    expect(sdk.connect).toHaveBeenCalledTimes(1);
    expect(sdk.joinRoom).toHaveBeenCalledWith({
      room: "crew-room",
      password: "crew-pass",
    });
    expect(publishedGroup).toBe("general");
    expect(publishedLabel).toBe("Ollama (voice)");
    expect(audio.source.connect).toHaveBeenCalledWith(audio.destination);
    expect(audio.source.start).toHaveBeenCalledTimes(1);

    const again = await publisher.speak(target, "second line");
    expect(again).toEqual({ ok: true });
    expect(sdk.connect).toHaveBeenCalledTimes(1);
    expect(audio.source.start).toHaveBeenCalledTimes(2);

    publisher.dispose();
    expect(sdk.stopPublishing).toHaveBeenCalledTimes(1);
    expect(sdk.leaveRoom).toHaveBeenCalledTimes(1);
    expect(sdk.disconnect).toHaveBeenCalledTimes(1);
  });

  it("returns synthesis errors without connecting to VDO", async () => {
    const sdk = setupSdk();
    const publisher = new AgentVoicePublisher({
      createSdk: async () => sdk,
      synthesize: async () => ({ ok: false, error: "No API key saved." }),
    });
    const result = await publisher.speak(target, "hello");
    expect(result).toEqual({ ok: false, error: "No API key saved." });
    expect(sdk.connect).not.toHaveBeenCalled();
  });
});
