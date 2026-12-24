import { useCallback, useEffect, useRef, useState } from "react";
import { FifoQueue } from "../lib/audioQueue";
import { synthesizeReadySpeech } from "../lib/tts";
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
 * Owner-only chat speech: calls ElevenLabs with this device's saved key,
 * plays the returned audio locally. Automatic owner-only agent whispers are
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

  const playSpeech = useCallback(
    async (
      rawText: string,
      messageId: number | null,
      opts: { silent?: boolean },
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
      const result = await synthesizeReadySpeech(text);
      if (epochRef.current !== epoch) return UNHEARD;
      if (!result.ok) {
        if (messageId !== null) setSpeakingMessageId(null);
        if (!opts.silent) setTtsError(result.error);
        return { ok: false, error: result.error };
      }
      let failed = false;
      const audio = new Audio(`data:audio/mpeg;base64,${result.audioBase64}`);
      audioRef.current = audio;
      let resolveDone: (() => void) | null = null;
      const donePromise = new Promise<void>((resolve) => {
        resolveDone = resolve;
      });
      const finish = () => {
        if (resolveDone) {
          const resolve = resolveDone;
          resolveDone = null;
          resolve();
        }
      };
      pendingFinishRef.current = finish;
      const clearIfCurrent = () => {
        if (epochRef.current === epoch && audioRef.current === audio) {
          audioRef.current = null;
          setSpeakingMessageId(null);
        }
      };
      audio.onended = () => {
        clearIfCurrent();
        finish();
      };
      audio.onerror = () => {
        failed = true;
        if (epochRef.current === epoch && audioRef.current === audio) {
          audioRef.current = null;
          setSpeakingMessageId(null);
          if (!opts.silent) setTtsError(PLAY_ERROR);
        }
        finish();
      };
      try {
        await audio.play();
      } catch {
        if (epochRef.current === epoch && audioRef.current === audio) {
          audioRef.current = null;
          setSpeakingMessageId(null);
          if (!opts.silent) setTtsError(PLAY_ERROR);
        }
        finish();
        // stop() during start-up also rejects play().
        if (epochRef.current !== epoch) return UNHEARD;
        return { ok: false, error: PLAY_ERROR };
      }
      // Always wait for playback to end: the FIFO queue starts the next
      // utterance only after this one finishes.
      await donePromise;
      if (pendingFinishRef.current === finish) pendingFinishRef.current = null;
      if (failed) return { ok: false, error: PLAY_ERROR };
      if (epochRef.current !== epoch) return { ok: true, stopped: "cut" };
      return { ok: true };
    },
    [],
  );

  const startSpeech = useCallback(
    (
      rawText: string,
      messageId: number | null,
      opts: { silent?: boolean; wait?: boolean } = {},
    ): Promise<SpeakMessageResult> => {
      const epoch = epochRef.current;
      return queue.enqueue(() =>
        playSpeech(rawText, messageId, { silent: opts.silent }, epoch),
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

  /** Auto-whisper an agent result/external whisper to its owner (queued FIFO). */
  const speakAuto = useCallback(
    (rawText: string, silent = true, wait = false): Promise<SpeakMessageResult> =>
      startSpeech(rawText, null, { silent, wait }),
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
