/**
 * Light/dark theme mode: "auto" follows the operating system's
 * color-scheme preference (desktop light/dark mode), "dark"/"light"
 * force a palette. CSS variables do the rest (:root[data-theme]).
 */

export type ThemeMode = "auto" | "dark" | "light";
export type ResolvedTheme = "dark" | "light";

export const THEME_MODE_STORAGE_KEY = "crew.themeMode.v1";
export const THEME_MODES: ThemeMode[] = ["auto", "dark", "light"];

export type ThemeStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

function defaultStorage(): ThemeStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "auto" || value === "dark" || value === "light";
}

export function loadThemeMode(
  storage: ThemeStorage | null = defaultStorage(),
): ThemeMode {
  try {
    const raw = storage?.getItem(THEME_MODE_STORAGE_KEY);
    if (isThemeMode(raw)) return raw;
  } catch {
    // Fall through to auto.
  }
  return "auto";
}

export function saveThemeMode(
  mode: ThemeMode,
  storage: ThemeStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(THEME_MODE_STORAGE_KEY, mode);
  } catch {
    // Persistence is best-effort.
  }
}

function systemPrefersLight(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches
  );
}

/** Resolve a mode to a concrete theme; pass prefersLight in tests. */
export function resolveTheme(
  mode: ThemeMode,
  prefersLight: boolean = systemPrefersLight(),
): ResolvedTheme {
  if (mode === "dark" || mode === "light") return mode;
  return prefersLight ? "light" : "dark";
}

/** Apply a resolved theme to the document root. Returns it. */
export function applyTheme(resolved: ResolvedTheme): ResolvedTheme {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = resolved;
  }
  return resolved;
}

export function applyThemeMode(mode: ThemeMode): ResolvedTheme {
  return applyTheme(resolveTheme(mode));
}
