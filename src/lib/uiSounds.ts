/**
 * ElevenLabs-generated UI notification sounds.
 *
 * Assets live in `public/sounds/*.mp3` and are generated with ElevenLabs
 * Sound Effects (text-to-sound). Playback is owner-only, local, best-effort,
 * and never blocks the event that triggered it.
 */

export type UiSoundEvent = "whisper" | "startup";

export type UiSoundSettings = {
  enabled: boolean;
  /** Playback volume 0..1. */
  volume: number;
  events: Record<UiSoundEvent, boolean>;
};

export const UI_SOUNDS_STORAGE_KEY = "crew.uiSounds.v1";
export const UI_SOUND_DEFAULT_VOLUME = 0.45;

export const UI_SOUND_EVENT_META: ReadonlyArray<{
  id: UiSoundEvent;
  label: string;
  description: string;
}> = [
  {
    id: "whisper",
    label: "Whisper / agent reply",
    description: "External whisper or agent answer arrives",
  },
  {
    id: "startup",
    label: "Startup jingle",
    description: "Played when Crew opens",
  },
];

export const UI_SOUND_EVENTS: ReadonlyArray<UiSoundEvent> =
  UI_SOUND_EVENT_META.map((m) => m.id);

export const DEFAULT_UI_SOUND_SETTINGS: UiSoundSettings = {
  enabled: true,
  volume: UI_SOUND_DEFAULT_VOLUME,
  events: {
    whisper: true,
    startup: true,
  },
};

export type UiSoundStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

type AudioLike = {
  volume: number;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  play: () => Promise<void> | void;
};

export type UiSoundDeps = {
  /** `null` explicitly disables playback (tests/browser without Audio). */
  AudioCtor?: (new (src: string) => AudioLike) | null;
  now?: () => number;
  createUrl?: (event: UiSoundEvent) => string;
};

function defaultStorage(): UiSoundStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function clampVolume(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return UI_SOUND_DEFAULT_VOLUME;
  }
  return Math.min(1, Math.max(0, value));
}

export function sanitizeUiSoundSettings(value: unknown): UiSoundSettings {
  const raw =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const rawEvents =
    raw.events && typeof raw.events === "object" && !Array.isArray(raw.events)
      ? (raw.events as Record<string, unknown>)
      : {};
  const events = {} as Record<UiSoundEvent, boolean>;
  for (const event of UI_SOUND_EVENTS) {
    const flag = rawEvents[event];
    events[event] =
      typeof flag === "boolean" ? flag : DEFAULT_UI_SOUND_SETTINGS.events[event];
  }
  return {
    enabled:
      typeof raw.enabled === "boolean"
        ? raw.enabled
        : DEFAULT_UI_SOUND_SETTINGS.enabled,
    volume: clampVolume(raw.volume),
    events,
  };
}

export function loadUiSoundSettings(
  storage: UiSoundStorage | null = defaultStorage(),
): UiSoundSettings {
  if (!storage) return sanitizeUiSoundSettings(DEFAULT_UI_SOUND_SETTINGS);
  try {
    const raw = storage.getItem(UI_SOUNDS_STORAGE_KEY);
    if (!raw) return sanitizeUiSoundSettings(DEFAULT_UI_SOUND_SETTINGS);
    return sanitizeUiSoundSettings(JSON.parse(raw));
  } catch {
    return sanitizeUiSoundSettings(DEFAULT_UI_SOUND_SETTINGS);
  }
}

export function saveUiSoundSettings(
  settings: unknown,
  storage: UiSoundStorage | null = defaultStorage(),
): UiSoundSettings {
  const clean = sanitizeUiSoundSettings(settings);
  if (!storage) return clean;
  try {
    storage.setItem(UI_SOUNDS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Persistence is best-effort.
  }
  return clean;
}

export function uiSoundUrl(
  event: UiSoundEvent,
  createUrl?: (event: UiSoundEvent) => string,
): string {
  if (createUrl) return createUrl(event);
  const base =
    typeof document !== "undefined" && document.baseURI
      ? document.baseURI
      : "http://localhost/";
  return new URL(`sounds/${event}.mp3`, base).href;
}

const activeSounds = new Set<AudioLike>();

export function playUiSound(
  event: UiSoundEvent,
  settings: UiSoundSettings,
  deps: UiSoundDeps & { force?: boolean; onDone?: () => void } = {},
): boolean {
  const clean = sanitizeUiSoundSettings(settings);
  if (!deps.force) {
    if (!clean.enabled || !clean.events[event]) return false;
  }
  const AudioCtor =
    deps.AudioCtor === null
      ? undefined
      : (deps.AudioCtor ??
        (typeof Audio !== "undefined"
          ? (Audio as unknown as new (src: string) => AudioLike)
          : undefined));
  if (!AudioCtor) return false;
  try {
    const audio = new AudioCtor(uiSoundUrl(event, deps.createUrl));
    audio.volume = clean.volume;
    activeSounds.add(audio);
    const cleanup = () => {
      activeSounds.delete(audio);
      deps.onDone?.();
    };
    audio.onended = cleanup;
    audio.onerror = cleanup;
    const played = audio.play();
    if (played && typeof (played as Promise<void>).catch === "function") {
      (played as Promise<void>).catch(cleanup);
    }
    return true;
  } catch {
    return false;
  }
}

/** Longest wait for a sound that never reports its end. */
export const UI_SOUND_MAX_WAIT_MS = 3_000;

/** Play a sound and wait for its end; returns at once when it is turned off. */
export function playUiSoundToEnd(
  event: UiSoundEvent,
  settings: UiSoundSettings,
  deps: UiSoundDeps = {},
): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, UI_SOUND_MAX_WAIT_MS);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    if (!playUiSound(event, settings, { ...deps, onDone: done })) done();
  });
}
