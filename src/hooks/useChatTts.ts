import { useCallback, useEffect, useRef, useState } from "react";
import { FifoQueue } from "../lib/audioQueue";
import { playParts, type SpeechCue } from "../lib/playParts";
import {
  speechParts,
  synthesizeReadySpeech,
  type ReadySpeechResult,
} from "../lib/tts";
import type { SpeechStopped } from "../lib/whisperInbox";

export type SpeakMessageResult = {
  ok: boolean;
  error?: string;
  /** Stopped or replaced instead of played to the end; not an error. */
  stopped?: SpeechStopped;
};

const UNHEARD: SpeakMessageResult = { ok: true, stopped: "unheard" };
const PLAY_ERROR = "Couldn't play the audio.";

/**
 * Owner-only chat speech: made by the voice in use on this device (lib/tts.ts)
 * and played locally. Automatic owner-only agent whispers are
 * queued FIFO and play one after another; an explicit speaker click
 * stops/replaces the current utterance (and any queued auto speech). Never
 * shares the key or sends anything to the crew.
 */
export function useChatTts() {
  const [speakingMessageId, setSpeakingMessageId] = useState<number | null>(
    null,
  );
  const [ttsError, setTtsError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [queue] = useState(() => new FifoQueue());
  const epochRef = useRef(0);
  const pendingFinishRef = useRef<(() => void) | null>(null);

  const stop = useCallback(() => {
    epochRef.current += 1;
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audioRef.current = null;
    }
    const finish = pendingFinishRef.current;
    pendingFinishRef.current = null;
    finish?.();
    setSpeakingMessageId(null);
    setTtsError(null);
  }, []);

  useEffect(
    () => () => {
      epochRef.current += 1;
      const audio = audioRef.current;
      if (audio) {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audioRef.current = null;
      }
      const finish = pendingFinishRef.current;
      pendingFinishRef.current = null;
      finish?.();
    },
    [],
  );

  /** Play one piece to its end. */
  const playPart = useCallback(
    async (
      speech: ReadySpeechResult,
      epoch: number,
      cue?: SpeechCue,
    ): Promise<SpeakMessageResult> => {
      if (epochRef.current !== epoch) return UNHEARD;
      if (!speech.ok) return { ok: false, error: speech.error };
      if (cue) {
        await cue();
        if (epochRef.current !== epoch) return UNHEARD;
      }
      const audio = new Audio(
        `data:${speech.mime};base64,${speech.audioBase64}`,
      );
      audioRef.current = audio;
      let failed = false;
      let finish = () => {};
      const ended = new Promise<void>((resolve) => {
        finish = resolve;
      });
      pendingFinishRef.current = finish;
      audio.onended = () => finish();
      audio.onerror = () => {
        failed = true;
        finish();
      };
      try {
        await audio.play();
      } catch {
        // stop() during start-up also rejects play().
        if (epochRef.current !== epoch) return UNHEARD;
        audioRef.current = null;
        pendingFinishRef.current = null;
        return { ok: false, error: PLAY_ERROR };
      }
      // The FIFO queue starts the next one only after this one finishes.
      await ended;
      if (epochRef.current !== epoch) return { ok: true, stopped: "cut" };
      audioRef.current = null;
      pendingFinishRef.current = null;
      return failed ? { ok: false, error: PLAY_ERROR } : { ok: true };
    },
    [],
  );

  const playSpeech = useCallback(
    async (
      rawText: string,
      messageId: number | null,
      opts: { silent?: boolean; cue?: SpeechCue },
      epoch: number,
    ): Promise<SpeakMessageResult> => {
      if (epochRef.current !== epoch) return UNHEARD;
      const text = typeof rawText === "string" ? rawText.trim() : "";
      if (!text) {
        const error = "Nothing to speak.";
        if (!opts.silent) setTtsError(error);
        return { ok: false, error };
      }
      setTtsError(null);
      if (messageId !== null) setSpeakingMessageId(messageId);
      const result = await playParts(
        speechParts(text),
        synthesizeReadySpeech,
        (speech, cue) => playPart(speech, epoch, cue),
        opts.cue,
      );
      // stop() has cleaned up already, and something else may be speaking.
      if (epochRef.current !== epoch) return result;
      if (messageId !== null) setSpeakingMessageId(null);
      if (!result.ok && !opts.silent) setTtsError(result.error ?? PLAY_ERROR);
      return result;
    },
    [playPart],
  );

  const startSpeech = useCallback(
    (
      rawText: string,
      messageId: number | null,
      opts: { silent?: boolean; cue?: SpeechCue } = {},
    ): Promise<SpeakMessageResult> => {
      const epoch = epochRef.current;
      return queue.enqueue(() =>
        playSpeech(rawText, messageId, opts, epoch),
      );
    },
    [playSpeech, queue],
  );

  const speakMessage = useCallback(
    async (messageId: number, rawText: string): Promise<SpeakMessageResult> => {
      if (speakingMessageId === messageId) {
        stop();
        return { ok: true };
      }
      // Explicit click replaces current/queued automatic speech.
      stop();
      return startSpeech(rawText, messageId);
    },
    [speakingMessageId, startSpeech, stop],
  );

  /**
   * Auto-whisper an agent result/external whisper to its owner (queued FIFO).
   * `cue` plays at its turn, once the speech is ready to start.
   */
  const speakAuto = useCallback(
    (
      rawText: string,
      silent = true,
      cue?: SpeechCue,
    ): Promise<SpeakMessageResult> =>
      startSpeech(rawText, null, { silent, cue }),
    [startSpeech],
  );

  return {
    speakMessage,
    speakAuto,
    stopSpeaking: stop,
    speakingMessageId,
    ttsError,
  };
}
