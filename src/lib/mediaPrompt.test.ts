import { describe, expect, it } from "vitest";
import {
  MEDIA_PROMPT_KEY,
  loadMediaPromptState,
  markMediaPromptAnswered,
  resetMediaPromptState,
  shouldShowMediaPrompt,
  type MediaPromptState,
  type StorageLike,
} from "./mediaPrompt";

function fakeStorage(initial: Record<string, string> = {}): StorageLike & {
  map: Map<string, string>;
} {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const unanswered: MediaPromptState = { answered: false, answeredAt: null };

describe("mediaPrompt state persistence", () => {
  it("defaults to not answered when missing or storage is null", () => {
    expect(loadMediaPromptState(fakeStorage())).toEqual({
      answered: false,
      answeredAt: null,
    });
    expect(loadMediaPromptState(null)).toEqual({
      answered: false,
      answeredAt: null,
    });
  });

  it("round-trips answered state with timestamp", () => {
    const storage = fakeStorage();
    markMediaPromptAnswered(1_700_000_000_000, storage);
    expect(storage.map.get(MEDIA_PROMPT_KEY)).toBe(
      JSON.stringify({ v: 1, answered: true, answeredAt: 1_700_000_000_000 }),
    );
    expect(loadMediaPromptState(storage)).toEqual({
      answered: true,
      answeredAt: 1_700_000_000_000,
    });
  });

  it("ignores malformed, wrong version, and invalid JSON", () => {
    for (const raw of [
      "{not json",
      "null",
      "[]",
      "{}",
      JSON.stringify({ v: 2, answered: true, answeredAt: 1 }),
      JSON.stringify({ v: 1, answered: false, answeredAt: 1 }),
      JSON.stringify({ v: 1, answered: true, answeredAt: "now" }),
      JSON.stringify({ v: 1, answered: true }),
    ]) {
      expect(loadMediaPromptState(fakeStorage({ [MEDIA_PROMPT_KEY]: raw }))).toEqual(
        { answered: false, answeredAt: null },
      );
    }
  });

  it("does not write when now is invalid", () => {
    const storage = fakeStorage();
    markMediaPromptAnswered(Number.NaN, storage);
    expect(storage.map.has(MEDIA_PROMPT_KEY)).toBe(false);
    markMediaPromptAnswered(-5, storage);
    expect(storage.map.has(MEDIA_PROMPT_KEY)).toBe(false);
  });

  it("resets and tolerates throwing storage", () => {
    const storage = fakeStorage();
    markMediaPromptAnswered(123, storage);
    resetMediaPromptState(storage);
    expect(storage.map.has(MEDIA_PROMPT_KEY)).toBe(false);
    expect(loadMediaPromptState(storage)).toEqual({
      answered: false,
      answeredAt: null,
    });

    const broken: StorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadMediaPromptState(broken)).toEqual({
      answered: false,
      answeredAt: null,
    });
    expect(() => markMediaPromptAnswered(1, broken)).not.toThrow();
    expect(() => resetMediaPromptState(broken)).not.toThrow();
  });
});

describe("shouldShowMediaPrompt", () => {
  const base = {
    state: unanswered,
    channelMode: "voice",
    micEnabled: false,
    camEnabled: false,
  };

  it("shows in voice and video rooms when unanswered and media off", () => {
    expect(shouldShowMediaPrompt(base)).toBe(true);
    expect(shouldShowMediaPrompt({ ...base, channelMode: "video" })).toBe(true);
    expect(shouldShowMediaPrompt({ ...base, connected: true })).toBe(true);
    expect(shouldShowMediaPrompt({ ...base, connected: false })).toBe(true);
  });

  it("hides once answered", () => {
    expect(
      shouldShowMediaPrompt({
        ...base,
        state: { answered: true, answeredAt: 1 },
      }),
    ).toBe(false);
  });

  it("never shows in idle, code, null, or unknown rooms", () => {
    for (const mode of ["idle", "code", null, undefined, "", "VOICE"]) {
      expect(shouldShowMediaPrompt({ ...base, channelMode: mode })).toBe(false);
    }
  });

  it("hides when mic or camera is already enabled", () => {
    expect(shouldShowMediaPrompt({ ...base, micEnabled: true })).toBe(false);
    expect(
      shouldShowMediaPrompt({ ...base, channelMode: "video", camEnabled: true }),
    ).toBe(false);
  });
});
