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
        mime: "audio/mpeg",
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
      mime: "audio/mpeg" as const,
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

  /** Publisher whose setup pauses at `step` until released. */
  function setupPaused(step: PauseStep) {
    const sdks: ReturnType<typeof setupSdk>[] = [];
    const audios: ReturnType<typeof setupAudio>[] = [];
    let release = () => {};
    let fail = () => {};
    const gate = new Promise<void>((resolve, reject) => {
      release = resolve;
      fail = () => reject(new Error("cancelled"));
    });
    let reached = false;
    // Only the first session pauses; later ones connect normally.
    const pause = async (at: PauseStep, sessionIndex: number) => {
      if (at !== step || sessionIndex !== 0) return;
      reached = true;
      await gate;
    };
    const publisher = new AgentVoicePublisher({
      createAudioContext: () => {
        const audio = setupAudio();
        const index = audios.push(audio) - 1;
        audio.ctx.resume.mockImplementationOnce(() => pause("resume", index));
        return audio.ctx as unknown as AudioContext;
      },
      createSdk: async () => {
        const sdk = setupSdk();
        const index = sdks.push(sdk) - 1;
        await pause("createSdk", index);
        sdk.connect = vi.fn(() => pause("connect", index));
        sdk.joinRoom = vi.fn(() => pause("joinRoom", index));
        sdk.publish = vi.fn(async () => {
          await pause("publish", index);
          return "crewvoice_test";
        });
        return sdk;
      },
      synthesize: async () => ({
        ok: true,
        audioBase64: btoa("mp3"),
        mime: "audio/mpeg",
        connection: {} as never,
      }),
    });
    return { publisher, sdks, audios, release, fail, wasReached: () => reached };
  }

  const setupOrder = ["resume", "createSdk", "connect", "joinRoom", "publish"] as const;
  type PauseStep = (typeof setupOrder)[number];

  it.each(setupOrder)(
    "goes no further and hangs up when disposed during %s",
    async (step) => {
      const paused = setupPaused(step);
      const speaking = paused.publisher.speak(target, "too late");
      await vi.waitFor(() => expect(paused.wasReached()).toBe(true));

      paused.publisher.dispose();
      paused.release();

      await expect(speaking).resolves.toEqual({
        ok: true,
        stopped: "unheard",
      });
      expect(paused.audios[0].ctx.close).toHaveBeenCalled();
      expect(paused.audios[0].source.start).not.toHaveBeenCalled();
      const sdk = paused.sdks[0];
      if (step === "resume") {
        expect(sdk).toBeUndefined();
        return;
      }
      expect(sdk.disconnect).toHaveBeenCalled();
      for (const later of ["connect", "joinRoom", "publish"] as const) {
        if (setupOrder.indexOf(later) > setupOrder.indexOf(step)) {
          expect(sdk[later]).not.toHaveBeenCalled();
        }
      }
    },
  );

  it("hangs up at once on dispose, without waiting for a stuck connect", async () => {
    const paused = setupPaused("connect");
    const speaking = paused.publisher.speak(target, "too late");
    await vi.waitFor(() => expect(paused.wasReached()).toBe(true));
    paused.publisher.dispose();
    expect(paused.sdks[0].disconnect).toHaveBeenCalled();
    // The real SDK rejects a cancelled connect; that is not a voice error.
    paused.fail();
    await expect(speaking).resolves.toEqual({
        ok: true,
        stopped: "unheard",
      });
  });

  it("speaks again in another channel after a dispose during setup", async () => {
    const paused = setupPaused("connect");
    const stale = paused.publisher.speak(target, "old channel");
    await vi.waitFor(() => expect(paused.wasReached()).toBe(true));
    paused.publisher.dispose();
    const fresh = paused.publisher.speak(
      { ...target, channelId: "hangout" },
      "new channel",
    );
    paused.release();
    await expect(stale).resolves.toEqual({ ok: true, stopped: "unheard" });
    await expect(fresh).resolves.toEqual({ ok: true });
    expect(paused.sdks).toHaveLength(2);
    expect(paused.sdks[0].publish).not.toHaveBeenCalled();
    expect(paused.sdks[1].publish).toHaveBeenCalledTimes(1);
    expect(paused.sdks[1].disconnect).not.toHaveBeenCalled();
    expect(paused.audios[1].source.start).toHaveBeenCalledTimes(1);
    paused.publisher.dispose();
    expect(paused.sdks[1].disconnect).toHaveBeenCalledTimes(1);
  });

  it.each(["connect", "joinRoom", "publish"] as const)(
    "cleans up when %s fails, and the next reply starts fresh",
    async (step) => {
      const paused = setupPaused(step);
      paused.fail();
      await expect(paused.publisher.speak(target, "first")).resolves.toEqual({
        ok: false,
        error: "Couldn't join the VDO room for public agent voice.",
      });
      expect(paused.sdks[0].disconnect).toHaveBeenCalled();
      expect(paused.audios[0].ctx.close).toHaveBeenCalled();
      await expect(paused.publisher.speak(target, "second")).resolves.toEqual({
        ok: true,
      });
      expect(paused.audios[1].source.start).toHaveBeenCalledTimes(1);
      paused.publisher.dispose();
    },
  );

  it("does not start or report an error when disposed while decoding", async () => {
    const paused = setupPaused("publish");
    paused.release();
    await paused.publisher.speak(target, "warm up");
    const { ctx, source } = paused.audios[0];
    let failDecode = () => {};
    ctx.decodeAudioData.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failDecode = () => reject(new Error("context closed"));
        }),
    );
    const speaking = paused.publisher.speak(target, "too late");
    await vi.waitFor(() => expect(ctx.decodeAudioData).toHaveBeenCalledTimes(2));
    paused.publisher.dispose();
    failDecode();
    await expect(speaking).resolves.toEqual({
        ok: true,
        stopped: "unheard",
      });
    expect(source.start).toHaveBeenCalledTimes(1);
  });

  it("reports a reply that dispose cut off as stopped, not as played", async () => {
    const audio = setupAudio({ autoEnd: false });
    const publisher = new AgentVoicePublisher({
      createSdk: async () => setupSdk(),
      createAudioContext: () => audio.ctx as unknown as AudioContext,
      synthesize: async () => ({
        ok: true,
        audioBase64: btoa("mp3"),
        mime: "audio/mpeg",
        connection: {} as never,
      }),
    });
    const speaking = publisher.speak(target, "long reply");
    await vi.waitFor(() => expect(audio.source.start).toHaveBeenCalled());
    publisher.dispose();
    await expect(speaking).resolves.toEqual({ ok: true, stopped: "cut" });
  });

  it("plays the whisper sound once the room speech is ready to start", async () => {
    const audio = setupAudio({ autoEnd: false });
    const sdk = setupSdk();
    const publisher = new AgentVoicePublisher({
      createSdk: async () => sdk,
      createAudioContext: () => audio.ctx as unknown as AudioContext,
      synthesize: async () => ({
        ok: true,
        audioBase64: btoa("mp3"),
        mime: "audio/mpeg",
        connection: {} as never,
      }),
    });
    let endSound = () => {};
    const cue = vi.fn(
      () => new Promise<void>((resolve) => (endSound = resolve)),
    );
    const speaking = publisher.speak(target, "hello room", cue);
    await vi.waitFor(() => expect(cue).toHaveBeenCalledTimes(1));
    expect(sdk.publish).toHaveBeenCalledTimes(1);
    expect(audio.ctx.decodeAudioData).toHaveBeenCalledTimes(1);
    expect(audio.source.start).not.toHaveBeenCalled();
    endSound();
    await vi.waitFor(() => expect(audio.source.start).toHaveBeenCalled());
    audio.source._end?.();
    await expect(speaking).resolves.toEqual({ ok: true });
    expect(cue).toHaveBeenCalledTimes(1);
    publisher.dispose();
  });
});
