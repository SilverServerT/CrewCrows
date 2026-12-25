import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_UI_SOUND_SETTINGS,
  UI_SOUNDS_STORAGE_KEY,
  UI_SOUND_MAX_WAIT_MS,
  loadUiSoundSettings,
  playUiSound,
  playUiSoundToEnd,
  sanitizeUiSoundSettings,
  saveUiSoundSettings,
  uiSoundUrl,
} from "./uiSounds";

function makeStorage() {
  const data = new Map<string, string>();
  return {
    getItem(key: string) {
      return data.has(key) ? (data.get(key) ?? null) : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    data,
  };
}

class FakeAudio {
  static created: FakeAudio[] = [];
  src: string;
  volume = 1;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  playResult: Promise<void> | void = Promise.resolve();
  playCalls = 0;
  constructor(src: string) {
    this.src = src;
    FakeAudio.created.push(this);
  }
  play() {
    this.playCalls += 1;
    return this.playResult;
  }
}

describe("ui sound settings", () => {
  it("loads defaults when empty or invalid", () => {
    expect(loadUiSoundSettings(makeStorage())).toEqual(
      DEFAULT_UI_SOUND_SETTINGS,
    );
    const bad = makeStorage();
    bad.setItem(UI_SOUNDS_STORAGE_KEY, "not json");
    expect(loadUiSoundSettings(bad)).toEqual(DEFAULT_UI_SOUND_SETTINGS);
    expect(loadUiSoundSettings(null)).toEqual(DEFAULT_UI_SOUND_SETTINGS);
  });

  it("sanitizes partial values and clamps volume", () => {
    const clean = sanitizeUiSoundSettings({
      enabled: false,
      volume: 3,
      events: { whisper: false, startup: "nope" },
    });
    expect(clean.enabled).toBe(false);
    expect(clean.volume).toBe(1);
    expect(clean.events.whisper).toBe(false);
    expect(clean.events.startup).toBe(true);
    expect(sanitizeUiSoundSettings({ volume: -2 }).volume).toBe(0);
    expect(sanitizeUiSoundSettings(null)).toEqual(DEFAULT_UI_SOUND_SETTINGS);
  });

  it("persists sanitized settings", () => {
    const storage = makeStorage();
    const saved = saveUiSoundSettings(
      { enabled: false, volume: 0.25, events: { whisper: false } },
      storage,
    );
    expect(saved.enabled).toBe(false);
    expect(saved.volume).toBe(0.25);
    expect(saved.events.whisper).toBe(false);
    expect(JSON.parse(storage.data.get(UI_SOUNDS_STORAGE_KEY) || "")).toEqual(
      saved,
    );
    expect(loadUiSoundSettings(storage)).toEqual(saved);
  });
});

describe("ui sound playback", () => {
  it("respects master and per-event toggles", () => {
    FakeAudio.created = [];
    const settings = {
      ...DEFAULT_UI_SOUND_SETTINGS,
      volume: 0.3,
      events: { ...DEFAULT_UI_SOUND_SETTINGS.events, startup: false },
    };
    expect(playUiSound("startup", settings, { AudioCtor: FakeAudio })).toBe(false);
    expect(
      playUiSound(
        "whisper",
        { ...settings, enabled: false },
        { AudioCtor: FakeAudio },
      ),
    ).toBe(false);
    expect(FakeAudio.created).toHaveLength(0);

    expect(
      playUiSound("whisper", settings, {
        AudioCtor: FakeAudio,
        createUrl: (event) => `https://app.test/sounds/${event}.mp3`,
      }),
    ).toBe(true);
    expect(FakeAudio.created).toHaveLength(1);
    const audio = FakeAudio.created[0]!;
    expect(audio.src).toBe("https://app.test/sounds/whisper.mp3");
    expect(audio.volume).toBe(0.3);
    expect(audio.playCalls).toBe(1);
  });

  it("force preview ignores toggles and handles failures", () => {
    FakeAudio.created = [];
    const settings = {
      ...DEFAULT_UI_SOUND_SETTINGS,
      enabled: false,
      events: { ...DEFAULT_UI_SOUND_SETTINGS.events, whisper: false },
    };
    expect(
      playUiSound("whisper", settings, {
        AudioCtor: FakeAudio,
        force: true,
        createUrl: (event) => `https://app.test/${event}.mp3`,
      }),
    ).toBe(true);
    expect(FakeAudio.created[0]?.playCalls).toBe(1);

    class FailingAudio extends FakeAudio {
      playResult = Promise.reject(new Error("blocked"));
    }
    expect(
      playUiSound("whisper", DEFAULT_UI_SOUND_SETTINGS, {
        AudioCtor: FailingAudio,
        createUrl: (event) => `https://app.test/${event}.mp3`,
      }),
    ).toBe(true);
  });

  it("builds default sound URLs and returns false without Audio", () => {
    expect(uiSoundUrl("startup")).toContain("/sounds/startup.mp3");
    expect(
      playUiSound("whisper", DEFAULT_UI_SOUND_SETTINGS, { AudioCtor: null }),
    ).toBe(false);
  });
});

describe("waiting for a ui sound", () => {
  const play = (settings = DEFAULT_UI_SOUND_SETTINGS) => {
    let done = false;
    const ended = playUiSoundToEnd("whisper", settings, {
      AudioCtor: FakeAudio,
    }).then(() => {
      done = true;
    });
    return { ended, isDone: () => done };
  };

  it("ends with the sound", async () => {
    const sound = play();
    await Promise.resolve();
    expect(sound.isDone()).toBe(false);
    FakeAudio.created.at(-1)?.onended?.();
    await sound.ended;
  });

  it("does not wait when the sound is off", async () => {
    await play({ ...DEFAULT_UI_SOUND_SETTINGS, enabled: false }).ended;
  });

  it("never holds speech back for long when the sound hangs", async () => {
    vi.useFakeTimers();
    try {
      const sound = play();
      await vi.advanceTimersByTimeAsync(UI_SOUND_MAX_WAIT_MS);
      expect(sound.isDone()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
