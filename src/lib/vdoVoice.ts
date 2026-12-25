/**
 * Public agent voice via VDO room audio.
 *
 * Private agent whispers play locally on the owner's device. When an agent
 * connection has public speech enabled, its owner synthesizes the reply with
 * the voice in use (tts.ts) and publishes the audio into the channel's VDO room/group using
 * the VDO.Ninja SDK, so everyone in the room hears it live through normal
 * VDO room audio. The publisher is audio-only and labelled `<agent> (voice)`
 * so Crew classifies it as AI presence, not a human guest.
 */

import { FifoQueue } from "./audioQueue";
import { agentVoiceLabel } from "./vdo";
import type { SpeechStopped } from "./whisperInbox";
import { playParts, type SpeechCue } from "./playParts";
import {
  speechParts,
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

export type PublicSpeechResult = {
  ok: boolean;
  error?: string;
  /** Stopped by dispose() instead of played to the end; not an error. */
  stopped?: SpeechStopped;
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

/** The parts of a session that need closing, also while it is being set up. */
type ClosableSession = Pick<VoiceSession, "ctx" | "source"> & {
  sdk: VdoVoiceSdkLike | null;
};

const UNHEARD: PublicSpeechResult = { ok: true, stopped: "unheard" };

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
  /** Session still connecting, so dispose() can hang it up as well. */
  private opening: ClosableSession | null = null;
  private deps: AgentVoicePublisherDeps;
  private queue = new FifoQueue();
  private epoch = 0;
  private finishCurrent: (() => void) | null = null;

  constructor(deps: AgentVoicePublisherDeps = {}) {
    this.deps = deps;
  }

  private async ensureSession(
    target: PublicSpeechTarget,
    epoch: number,
  ): Promise<VoiceSession> {
    const key = `${target.room}\u0000${target.password}\u0000${target.channelId}`;
    if (this.session?.key === key) return this.session;
    this.teardownSession();

    const createAudioContext =
      this.deps.createAudioContext ??
      (() => new AudioContext({ latencyHint: "interactive" }));
    const opening: ClosableSession = {
      ctx: createAudioContext(),
      sdk: null,
      source: null,
    };
    this.opening = opening;
    try {
      const session = await this.openSession(target, key, epoch, opening);
      this.session = session;
      return session;
    } catch (error) {
      this.closeSession(opening);
      throw error;
    } finally {
      this.opening = null;
    }
  }

  /** Join and publish, giving up at the first step after a dispose. */
  private async openSession(
    target: PublicSpeechTarget,
    key: string,
    epoch: number,
    opening: ClosableSession,
  ): Promise<VoiceSession> {
    const assertCurrent = () => {
      if (epoch !== this.epoch) throw new Error("Agent voice was disposed.");
    };
    const { ctx } = opening;
    await ctx.resume().catch(() => {});
    assertCurrent();
    const destination = ctx.createMediaStreamDestination();
    const createSdk = this.deps.createSdk ?? defaultCreateSdk;
    const sdk = await createSdk({
      room: target.room,
      password: target.password,
      salt: "vdo.ninja",
    });
    opening.sdk = sdk;
    assertCurrent();
    // VDO.Ninja clients in a group (Crew joins with &groupmode) only hear
    // publishers whose publisher-info `initial_group` includes their group.
    // The SDK whitelists metadata fields, so seed this before publish().
    const internal = sdk as unknown as { _pendingInfo?: Record<string, unknown> };
    internal._pendingInfo = {
      ...(internal._pendingInfo ?? {}),
      initial_group: target.channelId,
    };
    await sdk.connect();
    assertCurrent();
    await sdk.joinRoom({
      room: target.room,
      password: target.password,
    });
    assertCurrent();
    const streamID = `crewvoice_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    await sdk.publish(destination.stream, {
      streamID,
      label: agentVoiceLabel(target.agentName),
      room: target.room,
      password: target.password,
    });
    assertCurrent();
    return { key, sdk, ctx, destination, source: null };
  }

  async speak(
    target: PublicSpeechTarget,
    text: string,
    cue?: SpeechCue,
  ): Promise<PublicSpeechResult> {
    const epoch = this.epoch;
    // Public agent replies/whispers are queued FIFO: each utterance plays
    // to completion before the next starts (never cutting off the previous).
    return this.queue.enqueue(() => this.speakNow(target, text, epoch, cue));
  }

  private async speakNow(
    target: PublicSpeechTarget,
    text: string,
    epoch: number,
    cue?: SpeechCue,
  ): Promise<PublicSpeechResult> {
    if (epoch !== this.epoch) return UNHEARD;
    const synthesize = this.deps.synthesize ?? synthesizeReadySpeech;
    return playParts(
      speechParts(text),
      (part) => synthesize(part),
      (speech, partCue) => this.playPart(target, speech, epoch, partCue),
      cue,
    );
  }

  private async playPart(
    target: PublicSpeechTarget,
    speech: ReadySpeechResult,
    epoch: number,
    cue?: SpeechCue,
  ): Promise<PublicSpeechResult> {
    if (epoch !== this.epoch) return UNHEARD;
    if (!speech.ok) return speech;
    let session: VoiceSession;
    try {
      session = await this.ensureSession(target, epoch);
    } catch {
      if (epoch !== this.epoch) return UNHEARD;
      return {
        ok: false,
        error: "Couldn't join the VDO room for public agent voice.",
      };
    }
    if (epoch !== this.epoch) return UNHEARD;
    try {
      const audioBuffer = await session.ctx.decodeAudioData(
        base64ToArrayBuffer(speech.audioBase64),
      );
      if (epoch !== this.epoch) return UNHEARD;
      if (cue) {
        // Heard only on this device; the room gets just the speech.
        await cue();
        if (epoch !== this.epoch) return UNHEARD;
      }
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
      if (epoch !== this.epoch) return UNHEARD;
      const ended = new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          if (this.finishCurrent === finish) this.finishCurrent = null;
          clearTimeout(timer);
          resolve();
        };
        this.finishCurrent = finish;
        try {
          source.addEventListener("ended", finish);
        } catch {
          // Fallback timer below still resolves.
        }
        const ms = Math.max(1000, Math.ceil(audioBuffer.duration * 1000) + 500);
        const timer = setTimeout(finish, ms);
      });
      source.start();
      await ended;
      if (session.source === source) session.source = null;
      if (epoch !== this.epoch) return { ok: true, stopped: "cut" };
      return { ok: true };
    } catch {
      if (epoch !== this.epoch) return UNHEARD;
      return {
        ok: false,
        error: "Couldn't decode the speech for the room.",
      };
    }
  }

  private teardownSession(): void {
    const session = this.session;
    this.session = null;
    if (session) this.closeSession(session);
  }

  private closeSession(session: ClosableSession): void {
    try {
      session.source?.stop();
    } catch {
      // Source already stopped.
    }
    try {
      session.sdk?.stopPublishing();
    } catch {
      // Already stopped.
    }
    try {
      session.sdk?.leaveRoom?.();
    } catch {
      // Ignore teardown failures.
    }
    void Promise.resolve(session.sdk?.disconnect()).catch(() => {});
    void Promise.resolve(session.ctx.close()).catch(() => {});
  }

  dispose(): void {
    this.epoch += 1;
    const finish = this.finishCurrent;
    this.finishCurrent = null;
    finish?.();
    if (this.opening) this.closeSession(this.opening);
    this.teardownSession();
  }
}
