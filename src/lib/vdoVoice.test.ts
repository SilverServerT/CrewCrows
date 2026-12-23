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

function setupAudio({ autoEnd = true } = {}) {
  const source = {
    buffer: null as AudioBuffer | null,
    connect: vi.fn(),
    start: vi.fn(() => {
      if (autoEnd) source._end?.();
    }),
    stop: vi.fn(),
    addEventListener: vi.fn((event: string, cb: () => void) => {
      if (event === "ended") source._end = cb;
    }),
    _end: undefined as (() => void) | undefined,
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

  it("queues concurrent public replies so each plays after the previous ends", async () => {
    const sdk = setupSdk();
    const sources: Array<{
      buffer: AudioBuffer | null;
      connect: ReturnType<typeof vi.fn>;
      start: ReturnType<typeof vi.fn>;
      stop: ReturnType<typeof vi.fn>;
      addEventListener: ReturnType<typeof vi.fn>;
      _end?: () => void;
    }> = [];
    const ctx = {
      resume: vi.fn(async () => {}),
      createMediaStreamDestination: vi.fn(() => ({ stream: {} as MediaStream })),
      decodeAudioData: vi.fn(async () => ({ duration: 2 }) as AudioBuffer),
      createBufferSource: vi.fn(() => {
        const src = {
          buffer: null as AudioBuffer | null,
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
          addEventListener: vi.fn((event: string, cb: () => void) => {
            if (event === "ended") src._end = cb;
          }),
          _end: undefined as (() => void) | undefined,
        };
        sources.push(src);
        return src;
      }),
      close: vi.fn(async () => {}),
    };
    const synthesize = vi.fn(async () => ({
      ok: true as const,
      audioBase64: btoa("mp3"),
      connection: {} as never,
    }));
    const publisher = new AgentVoicePublisher({
      createSdk: async () => sdk,
      createAudioContext: () => ctx as unknown as AudioContext,
      synthesize,
    });

    const first = publisher.speak(target, "first agent reply");
    const second = publisher.speak(target, "second agent reply");
    await vi.waitFor(() => expect(sources[0]?.start).toHaveBeenCalledTimes(1));
    // The second reply waits for the first to finish instead of cutting it off.
    expect(sources).toHaveLength(1);
    expect(synthesize).toHaveBeenCalledTimes(1);
    sources[0]?._end?.();
    await vi.waitFor(() => expect(sources[1]?.start).toHaveBeenCalledTimes(1));
    expect(synthesize).toHaveBeenCalledTimes(2);
    sources[1]?._end?.();
    await expect(first).resolves.toEqual({ ok: true });
    await expect(second).resolves.toEqual({ ok: true });
    publisher.dispose();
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
