import { useCallback, useEffect, useRef, useState } from "react";
import {
  loadUiSoundSettings,
  playUiSound,
  playUiSoundToEnd,
  saveUiSoundSettings,
  type UiSoundEvent,
  type UiSoundSettings,
} from "../lib/uiSounds";

/** App sounds and their settings. `playSound` keeps its identity: agent answers depend on it. */
export function useUiSounds() {
  const [uiSoundSettings, setUiSoundSettings] =
    useState<UiSoundSettings>(loadUiSoundSettings);
  const uiSoundSettingsRef = useRef(uiSoundSettings);
  useEffect(() => {
    uiSoundSettingsRef.current = uiSoundSettings;
  }, [uiSoundSettings]);
  const playSound = useCallback((event: UiSoundEvent) => {
    playUiSound(event, uiSoundSettingsRef.current);
  }, []);
  /** The whisper sound, for the speech queue to play right before a speech. */
  const whisperCue = useCallback(
    () => playUiSoundToEnd("whisper", uiSoundSettingsRef.current),
    [],
  );
  const changeUiSoundSettings = useCallback((next: UiSoundSettings) => {
    const saved = saveUiSoundSettings(next);
    uiSoundSettingsRef.current = saved;
    setUiSoundSettings(saved);
  }, []);
  const testUiSound = useCallback((event: UiSoundEvent) => {
    playUiSound(event, uiSoundSettingsRef.current, { force: true });
  }, []);

  return {
    uiSoundSettings,
    playSound,
    whisperCue,
    changeUiSoundSettings,
    testUiSound,
  };
}
