import { useCallback, useEffect, type RefObject } from "react";
import type { useAgentVoice } from "./useAgentVoice";
import type { useChatTts } from "./useChatTts";
import type { useAgentJobDesk } from "./useAgentJobDesk";
import type { CrewAgentResult } from "../lib/agentJobs";
import type { Crew } from "../lib/crews";
import { findReadyTtsConnection, summarizeForSpeech } from "../lib/tts";
import type { useUiSounds } from "./useUiSounds";

/** Speak agent answers, publicly or here, as their connection says. */
export function useAgentSpeech({
  speakAuto,
  speakPublic,
  playSound,
  whisperCue,
  channelIdRef,
  crewRef,
  agentSpeechRef,
}: {
  speakAuto: ReturnType<typeof useChatTts>["speakAuto"];
  speakPublic: ReturnType<typeof useAgentVoice>["speakPublic"];
  playSound: ReturnType<typeof useUiSounds>["playSound"];
  whisperCue: ReturnType<typeof useUiSounds>["whisperCue"];
  channelIdRef: RefObject<string | null>;
  crewRef: RefObject<Crew>;
  agentSpeechRef: ReturnType<typeof useAgentJobDesk>["agentSpeechRef"];
}) {
  // Only called for results executed on this device (appendAgentResult).
  const handleAgentSpeech = useCallback(
    (result: CrewAgentResult) => {
      // Without a voice nothing will be spoken: the sound alone announces it.
      if (!findReadyTtsConnection()) playSound("whisper");
      const text = result.text?.trim();
      if (!text) return;
      // Voice gets a short summary (first 1-2 sentences); chat keeps the full reply.
      const spoken = summarizeForSpeech(text) || text;
      if (result.public) {
        const channelId = result.channelId ?? channelIdRef.current;
        if (!channelId) return;
        const currentCrew = crewRef.current;
        void speakPublic(
          {
            room: currentCrew.room,
            password: currentCrew.password,
            channelId,
            agentName: result.from,
          },
          spoken,
          whisperCue,
        );
      } else {
        void speakAuto(spoken, true, whisperCue);
      }
    },
    [speakAuto, speakPublic, playSound, whisperCue, channelIdRef, crewRef],
  );
  useEffect(() => {
    agentSpeechRef.current = handleAgentSpeech;
    return () => {
      agentSpeechRef.current = null;
    };
  }, [handleAgentSpeech, agentSpeechRef]);
}
