/**
 * Chat timestamp formatting + the 24-hour preference.
 *
 * 24-hour is the default (absent/invalid stored value = true); the
 * user can switch back to 12-hour in Settings → Appearance. The
 * preference persists best-effort under "crew.time24h.v1" as "1"/"0".
 */

export const TIME24H_STORAGE_KEY = "crew.time24h.v1";

export type TimeStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

function defaultStorage(): TimeStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Format a chat timestamp as hour:minute. When use24h is true the
 * 24-hour cycle is forced (hourCycle "h23"); otherwise 12-hour with
 * an AM/PM marker is forced (hour12). Pass an explicit locale in
 * tests for determinism; production omits it (system locale).
 */
export function formatChatTime(
  ts: number,
  use24h: boolean,
  locale?: string,
): string {
  return new Date(ts).toLocaleTimeString(
    locale,
    use24h
      ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
      : { hour: "2-digit", minute: "2-digit", hour12: true },
  );
}

/** Stored preference; absent or invalid means 24-hour (the default). */
export function loadTime24h(
  storage: TimeStorage | null = defaultStorage(),
): boolean {
  try {
    const raw = storage?.getItem(TIME24H_STORAGE_KEY);
    if (raw === "0") return false;
    if (raw === "1") return true;
  } catch {
    // Fall through to the default.
  }
  return true;
}

export function saveTime24h(
  use24h: boolean,
  storage: TimeStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(TIME24H_STORAGE_KEY, use24h ? "1" : "0");
  } catch {
    // Persistence is best-effort.
  }
}
