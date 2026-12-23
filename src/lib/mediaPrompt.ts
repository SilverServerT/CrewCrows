/**
 * One-time per-device prompt asking whether to turn on mic/camera on the
 * first voice/video join. Media always starts disabled; this only tracks
 * whether the user has answered (or already enabled media manually).
 * Storage-injectable pure helpers for tests.
 */

export const MEDIA_PROMPT_KEY = "crew.mediaPrompt.v1";

export type MediaPromptState = {
  answered: boolean;
  answeredAt: number | null;
};

export type StorageLike = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
};

const NOT_ANSWERED: MediaPromptState = { answered: false, answeredAt: null };

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadMediaPromptState(
  storage: StorageLike | null = defaultStorage(),
): MediaPromptState {
  if (!storage) return NOT_ANSWERED;
  try {
    const raw = storage.getItem(MEDIA_PROMPT_KEY);
    if (!raw) return NOT_ANSWERED;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NOT_ANSWERED;
    }
    const rec = parsed as Record<string, unknown>;
    if (
      rec.v !== 1 ||
      rec.answered !== true ||
      typeof rec.answeredAt !== "number" ||
      !Number.isFinite(rec.answeredAt)
    ) {
      return NOT_ANSWERED;
    }
    return { answered: true, answeredAt: rec.answeredAt };
  } catch {
    return NOT_ANSWERED;
  }
}

export function markMediaPromptAnswered(
  now: number = Date.now(),
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage || !Number.isFinite(now) || now < 0) return;
  try {
    storage.setItem(
      MEDIA_PROMPT_KEY,
      JSON.stringify({ v: 1, answered: true, answeredAt: now }),
    );
  } catch {
    // Persistence is best-effort.
  }
}

export function shouldShowMediaPrompt(input: {
  state: MediaPromptState;
  channelMode: string | null | undefined;
  micEnabled: boolean;
  camEnabled: boolean;
  connected?: boolean;
}): boolean {
  if (input.state.answered) return false;
  if (input.channelMode !== "voice" && input.channelMode !== "video") {
    return false;
  }
  if (input.micEnabled || input.camEnabled) return false;
  return true;
}

export function resetMediaPromptState(
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(MEDIA_PROMPT_KEY);
  } catch {
    // Best-effort.
  }
}
