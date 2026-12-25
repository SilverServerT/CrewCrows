import { useEffect, useState } from "react";
import { applyAccent, loadAccent, saveAccent } from "../lib/accent";
import {
  applyThemeMode,
  loadThemeMode,
  resolveTheme,
  saveThemeMode,
  type ResolvedTheme,
  type ThemeMode,
} from "../lib/theme";
import { loadTime24h, saveTime24h } from "../lib/timeFormat";
import {
  loadLayoutPreset,
  loadVideoQuality,
  saveLayoutPreset,
  saveVideoQuality,
  type VideoQualityId,
} from "../lib/vdo";

/**
 * How the app looks on this device, saved as it changes. The theme, layout and
 * quality are part of the guest address: a different first value reloads the call.
 */
export function useAppearance() {
  // Accent color + light/dark mode (auto follows the OS preference).
  const [accent, setAccent] = useState<string>(loadAccent);
  const [layoutPreset, setLayoutPreset] = useState<string>(loadLayoutPreset);
  useEffect(() => {
    saveLayoutPreset(layoutPreset);
  }, [layoutPreset]);
  const [videoQuality, setVideoQuality] =
    useState<VideoQualityId>(loadVideoQuality);
  useEffect(() => {
    saveVideoQuality(videoQuality);
  }, [videoQuality]);
  // Chat timestamps default to 24-hour; the Settings toggle switches
  // back to 12-hour. Persisted best-effort (crew.time24h.v1).
  const [time24h, setTime24h] = useState<boolean>(loadTime24h);
  useEffect(() => {
    saveTime24h(time24h);
  }, [time24h]);
  const [themeMode, setThemeMode] = useState<ThemeMode>(loadThemeMode);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(loadThemeMode()),
  );
  useEffect(() => {
    applyAccent(accent, resolvedTheme);
    saveAccent(accent);
  }, [accent, resolvedTheme]);
  useEffect(() => {
    const apply = () => setResolvedTheme(applyThemeMode(themeMode));
    apply();
    saveThemeMode(themeMode);
    if (themeMode !== "auto") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => apply();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [themeMode]);

  return {
    accent,
    setAccent,
    layoutPreset,
    setLayoutPreset,
    videoQuality,
    setVideoQuality,
    time24h,
    setTime24h,
    themeMode,
    setThemeMode,
    resolvedTheme,
  };
}
