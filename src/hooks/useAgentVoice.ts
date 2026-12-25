import { useCallback, useEffect, useRef, useState } from "react";
import type { SpeechCue } from "../lib/playParts";
import {
  AgentVoicePublisher,
  type PublicSpeechTarget,
} from "../lib/vdoVoice";

/**
 * Public agent voice publisher for the active crew/channel context. Lazily
 * creates one hidden audio-only VDO publisher and tears it down when the
 * context changes (channel/crew switch) or the app unmounts.
 */
export function useAgentVoice(contextKey?: string | null) {
  const engineRef = useRef<AgentVoicePublisher | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  useEffect(
    () => () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    },
    [contextKey],
  );

  const speakPublic = useCallback(
    async (target: PublicSpeechTarget, text: string, cue?: SpeechCue) => {
      const engine =
        engineRef.current ?? (engineRef.current = new AgentVoicePublisher());
      const result = await engine.speak(target, text, cue);
      setVoiceError(
        result.ok ? null : (result.error ?? "Public agent voice failed."),
      );
      return result;
    },
    [],
  );

  const stopVoice = useCallback(() => {
    engineRef.current?.dispose();
    engineRef.current = null;
    setVoiceError(null);
  }, []);

  return { speakPublic, stopVoice, voiceError };
}
