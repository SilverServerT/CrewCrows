/**
 * Public agent voice via VDO room audio.
 *
 * Private agent whispers play locally on the owner's device. When an agent
 * connection has public speech enabled, its owner synthesizes the reply with
 * ElevenLabs and publishes the audio into the channel's VDO room/group using
 * the VDO.Ninja SDK, so everyone in the room hears it live through normal
 * VDO room audio. The publisher is audio-only and labelled `<agent> (voice)`
 * so Crew classifies it as AI presence, not a human guest.
 */

import { agentVoiceLabel } from "./vdo";
import {
  synthesizeReadySpeech,
  type ReadySpeechResult,
  type SynthesizeElevenLabsDeps,
} from "./tts";

export type PublicSpeechTarget = {
  room: string;
  password: string;
  channelId: string;
  agentName: string;
};

export type VdoVoiceSdkLike = {
  connect: () => Promise<void>;
  joinRoom: (options: { room: string; password?: string }) => Promise<void>;
  publish: (
    stream: MediaStream,
    options: {
      streamID: string;
      label?: string;
      room?: string;
      password?: string;
    },
  ) => Promise<string>;
  stopPublishing: () => void;
  leaveRoom?: () => void;
  disconnect: () => Promise<void>;
};

export type AgentVoicePublisherDeps = {
  createSdk?: (options: {
    room: string;
    password: string;
    salt: string;
  }) => Promise<VdoVoiceSdkLike>;
  createAudioContext?: () => AudioContext;
  synthesize?: (
    text: string,
    deps?: SynthesizeElevenLabsDeps,
  ) => Promise<ReadySpeechResult>;
};

type VoiceSession = {
  key: string;
  sdk: VdoVoiceSdkLike;
  ctx: AudioContext;
  destination: MediaStreamAudioDestinationNode;
  source: AudioBufferSourceNode | null;
};

async function defaultCreateSdk(options: {
  room: string;
  password: string;
  salt: string;
}): Promise<VdoVoiceSdkLike> {
  const mod = await import("@vdoninja/sdk");
  const Ctor = mod.default as unknown as new (
    opts: Record<string, unknown>,
  ) => VdoVoiceSdkLike;
  return new Ctor({
    room: options.room,
    password: options.password,
    salt: options.salt,
  });
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export class AgentVoicePublisher {
  private session: VoiceSession | null = null;
  private deps: AgentVoicePublisherDeps;

  constructor(deps: AgentVoicePublisherDeps = {}) {
    this.deps = deps;
  }

  private async ensureSession(
    target: PublicSpeechTarget,
  ): Promise<VoiceSession> {
    const key = `${target.room}\u0000${target.password}\u0000${target.channelId}`;
    if (this.session?.key === key) return this.session;
    this.dispose();

    const createAudioContext =
      this.deps.createAudioContext ??
      (() => new AudioContext({ latencyHint: "interactive" }));
    const ctx = createAudioContext();
    await ctx.resume().catch(() => {});
    const destination = ctx.createMediaStreamDestination();
    const createSdk = this.deps.createSdk ?? defaultCreateSdk;
    const sdk = await createSdk({
      room: target.room,
      password: target.password,
      salt: "vdo.ninja",
    });
    // VDO.Ninja clients in a group (Crew joins with &groupmode) only hear
    // publishers whose publisher-info `initial_group` includes their group.
    // The SDK whitelists metadata fields, so seed this before publish().
    const internal = sdk as unknown as { _pendingInfo?: Record<string, unknown> };
    internal._pendingInfo = {
      ...(internal._pendingInfo ?? {}),
      initial_group: target.channelId,
    };
    await sdk.connect();
    await sdk.joinRoom({
      room: target.room,
      password: target.password,
    });
    const streamID = `crewvoice_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    await sdk.publish(destination.stream, {
      streamID,
      label: agentVoiceLabel(target.agentName),
      room: target.room,
      password: target.password,
    });
    const session: VoiceSession = {
      key,
      sdk,
      ctx,
      destination,
      source: null,
    };
    this.session = session;
    return session;
  }

  async speak(
    target: PublicSpeechTarget,
    text: string,
    waitForEnd = false,
  ): Promise<{ ok: boolean; error?: string }> {
    const synthesize = this.deps.synthesize ?? synthesizeReadySpeech;
    const speech = await synthesize(text);
    if (!speech.ok) return speech;
    let session: VoiceSession;
    try {
      session = await this.ensureSession(target);
    } catch {
      return {
        ok: false,
        error: "Couldn't join the VDO room for public agent voice.",
      };
    }
    try {
      const audioBuffer = await session.ctx.decodeAudioData(
        base64ToArrayBuffer(speech.audioBase64),
      );
      if (session.source) {
        try {
          session.source.stop();
        } catch {
          // Source already stopped.
        }
        session.source = null;
      }
      const source = session.ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(session.destination);
      session.source = source;
      await session.ctx.resume().catch(() => {});
      const ended = waitForEnd
        ? new Promise<void>((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              clearTimeout(timer);
              resolve();
            };
            try {
              source.addEventListener("ended", finish);
            } catch {
              // Fallback timer below still resolves.
            }
            const ms = Math.max(1000, Math.ceil(audioBuffer.duration * 1000) + 500);
            const timer = setTimeout(finish, ms);
          })
        : null;
      source.start();
      if (ended) await ended;
      return { ok: true };
    } catch {
      return {
        ok: false,
        error: "Couldn't decode ElevenLabs audio for the room.",
      };
    }
  }

  dispose(): void {
    const session = this.session;
    this.session = null;
    if (!session) return;
    try {
      session.source?.stop();
    } catch {
      // Source already stopped.
    }
    try {
      session.sdk.stopPublishing();
    } catch {
      // Already stopped.
    }
    try {
      session.sdk.leaveRoom?.();
    } catch {
      // Ignore teardown failures.
    }
    void Promise.resolve(session.sdk.disconnect()).catch(() => {});
    void Promise.resolve(session.ctx.close()).catch(() => {});
  }
}
