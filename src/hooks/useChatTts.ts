import { useCallback, useEffect, useRef, useState } from "react";
import { getSecret } from "../lib/connectionSecrets";
import {
  isConnectionEnabled,
  loadConnections,
  type ConnectionEntry,
} from "../lib/connections";
import { templateById } from "../lib/connectionTemplates";
import {
  DEFAULT_ELEVENLABS_VOICE_ID,
  ELEVENLABS_TTS_MODEL,
  synthesizeElevenLabsSpeech,
} from "../lib/tts";

/**
 * TTS connections usable for the chat speaker button: enabled, ElevenLabs,
 * and with a saved key (the template requires one).
 */
export function isTtsConnectionReady(c: ConnectionEntry): boolean {
  if (c.kind !== "tts" || !isConnectionEnabled(c)) return false;
  const template = templateById(c.templateId ?? undefined);
  if (template?.auth.type === "none") return true;
  return Boolean(getSecret(c.id)?.secret);
}

export type SpeakMessageResult = { ok: boolean; error?: string };

/**
 * Owner-only chat speech: calls ElevenLabs with this device's saved key
 * only on an explicit speaker click, plays the returned audio locally,
 * and stops/replaces any previous utterance. Never shares the key or
 * sends anything to the crew.
 */
export function useChatTts() {
  const [speakingMessageId, setSpeakingMessageId] = useState<number | null>(
    null,
  );
  const [ttsError, setTtsError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const seqRef = useRef(0);

  const stop = useCallback(() => {
    seqRef.current += 1;
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audioRef.current = null;
    }
    setSpeakingMessageId(null);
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
    },
    [],
  );

  const speakMessage = useCallback(
    async (messageId: number, rawText: string): Promise<SpeakMessageResult> => {
      if (speakingMessageId === messageId) {
        stop();
        return { ok: true };
      }
      stop();
      const text = typeof rawText === "string" ? rawText.trim() : "";
      if (!text) {
        const error = "Nothing to speak.";
        setTtsError(error);
        return { ok: false, error };
      }
      const all = loadConnections();
      const conn = all.find(
        (c) => c.templateId === "elevenlabs" && isTtsConnectionReady(c),
      );
      if (!conn) {
        const error =
          "Add an ElevenLabs TTS connection in Settings → Connections first (owner-only — runs on this device).";
        setTtsError(error);
        return { ok: false, error };
      }
      const secret = getSecret(conn.id);
      if (!secret?.secret) {
        const error =
          "That TTS connection has no API key saved — edit it in Settings → Connections.";
        setTtsError(error);
        return { ok: false, error };
      }
      const voiceId =
        (conn.model ?? "").trim() || DEFAULT_ELEVENLABS_VOICE_ID;
      const seq = ++seqRef.current;
      setTtsError(null);
      setSpeakingMessageId(messageId);
      const result = await synthesizeElevenLabsSpeech({
        baseUrl: conn.url,
        voiceId,
        apiKey: secret.secret,
        text,
        modelId: ELEVENLABS_TTS_MODEL,
      });
      if (seq !== seqRef.current) return { ok: true };
      if (!result.ok) {
        setSpeakingMessageId(null);
        setTtsError(result.error);
        return { ok: false, error: result.error };
      }
      const audio = new Audio(`data:audio/mpeg;base64,${result.audioBase64}`);
      audioRef.current = audio;
      audio.onended = () => {
        if (seqRef.current === seq) {
          audioRef.current = null;
          setSpeakingMessageId(null);
        }
      };
      audio.onerror = () => {
        if (seqRef.current === seq) {
          audioRef.current = null;
          setSpeakingMessageId(null);
          setTtsError("Couldn't play the audio.");
        }
      };
      try {
        await audio.play();
      } catch {
        if (seqRef.current === seq) {
          audioRef.current = null;
          setSpeakingMessageId(null);
          setTtsError("Couldn't play the audio.");
        }
        return { ok: false, error: "Couldn't play the audio." };
      }
      return { ok: true };
    },
    [speakingMessageId, stop],
  );

  return {
    speakMessage,
    stopSpeaking: stop,
    speakingMessageId,
    ttsError,
  };
}
