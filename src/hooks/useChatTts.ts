import { useCallback, useEffect, useRef, useState } from "react";
import { synthesizeReadySpeech } from "../lib/tts";

export type SpeakMessageResult = { ok: boolean; error?: string };

/**
 * Owner-only chat speech: calls ElevenLabs with this device's saved key,
 * plays the returned audio locally, and stops/replaces any previous
 * utterance. Used for explicit speaker clicks and automatic owner-only
 * agent whispers. Never shares the key or sends anything to the crew.
 */
export function useChatTts() {
  const [speakingMessageId, setSpeakingMessageId] = useState<number | null>(
    null,
  );
  const [ttsError, setTtsError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const seqRef = useRef(0);
  const pendingFinishRef = useRef<(() => void) | null>(null);

  const stop = useCallback(() => {
    seqRef.current += 1;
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
      seqRef.current += 1;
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

  const startSpeech = useCallback(
    async (
      rawText: string,
      messageId: number | null,
      opts: { silent?: boolean; wait?: boolean } = {},
    ): Promise<SpeakMessageResult> => {
      stop();
      const text = typeof rawText === "string" ? rawText.trim() : "";
      if (!text) {
        const error = "Nothing to speak.";
        if (!opts.silent) setTtsError(error);
        return { ok: false, error };
      }
      const seq = ++seqRef.current;
      setTtsError(null);
      if (messageId !== null) setSpeakingMessageId(messageId);
      const result = await synthesizeReadySpeech(text);
      if (seq !== seqRef.current) return { ok: true };
      if (!result.ok) {
        if (messageId !== null) setSpeakingMessageId(null);
        if (!opts.silent) setTtsError(result.error);
        return { ok: false, error: result.error };
      }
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
      audio.onended = () => {
        if (seqRef.current === seq) {
          audioRef.current = null;
          setSpeakingMessageId(null);
        }
        finish();
      };
      audio.onerror = () => {
        if (seqRef.current === seq) {
          audioRef.current = null;
          setSpeakingMessageId(null);
          if (!opts.silent) setTtsError("Couldn't play the audio.");
        }
        finish();
      };
      try {
        await audio.play();
      } catch {
        if (seqRef.current === seq) {
          audioRef.current = null;
          setSpeakingMessageId(null);
          if (!opts.silent) setTtsError("Couldn't play the audio.");
        }
        finish();
        return { ok: false, error: "Couldn't play the audio." };
      }
      if (opts.wait) await donePromise;
      return { ok: true };
    },
    [stop],
  );

  const speakMessage = useCallback(
    async (messageId: number, rawText: string): Promise<SpeakMessageResult> => {
      if (speakingMessageId === messageId) {
        stop();
        return { ok: true };
      }
      return startSpeech(rawText, messageId);
    },
    [speakingMessageId, startSpeech, stop],
  );

  /** Auto-whisper an agent result/external whisper to its owner (silent by default when no TTS). */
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
