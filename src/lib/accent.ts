/**
 * Accent color presets. The CSS side lives in index.css
 * (:root[data-accent="…"] tokens); these values drive the injected
 * VDO stage theme (speaking outline, tile pill) which is built as a
 * string in src/lib/vdo.ts.
 */

export type AccentPreset = {
  id: string;
  label: string;
  accent: string;
  strong: string;
  light: string;
  /** "r,g,b" triplet for rgba() composition in the stage theme. */
  rgb: string;
};

export const ACCENTS: AccentPreset[] = [
  { id: "mint-light", label: "Mint Light", accent: "#86d7b9", strong: "#58c89f", light: "#b4e6d4", rgb: "134,215,185" },
  { id: "green", label: "Crow Green", accent: "#3dba8c", strong: "#2f9a74", light: "#4fd39f", rgb: "61,186,140" },
  { id: "mint-deep", label: "Mint Deep", accent: "#297d5e", strong: "#1c5641", light: "#38ab80", rgb: "41,125,94" },
  { id: "ocean-light", label: "Ocean Light", accent: "#a7d2f4", strong: "#71b6ed", light: "#dbecfa", rgb: "167,210,244" },
  { id: "ocean", label: "Ocean", accent: "#4da3e8", strong: "#2f7fc4", light: "#79c2ff", rgb: "77,163,232" },
  { id: "ocean-deep", label: "Ocean Deep", accent: "#1a7bc9", strong: "#14609c", light: "#3b9ae6", rgb: "26,123,201" },
  { id: "violet-light", label: "Violet Light", accent: "#ded3f8", strong: "#b69ef0", light: "#e4dcf9", rgb: "222,211,248" },
  { id: "violet", label: "Violet", accent: "#9b7bea", strong: "#7a5ad6", light: "#bda6ff", rgb: "155,123,234" },
  { id: "violet-deep", label: "Violet Deep", accent: "#6635df", strong: "#4e1fc2", light: "#8e69e7", rgb: "102,53,223" },
  { id: "amber-light", label: "Amber Light", accent: "#f3ce98", strong: "#ecb461", light: "#f9e8cf", rgb: "243,206,152" },
  { id: "amber", label: "Amber", accent: "#e8a33d", strong: "#c67f24", light: "#ffc46b", rgb: "232,163,61" },
  { id: "amber-deep", label: "Amber Deep", accent: "#bd7a16", strong: "#8f5c11", light: "#e69a2b", rgb: "189,122,22" },
  { id: "rose-light", label: "Rose Light", accent: "#f6c2cf", strong: "#ed8da6", light: "#fadce3", rgb: "246,194,207" },
  { id: "rose", label: "Rose", accent: "#e86a8a", strong: "#c74a68", light: "#ff9db4", rgb: "232,106,138" },
  { id: "rose-deep", label: "Rose Deep", accent: "#dd2352", strong: "#b21b42", light: "#e5587c", rgb: "221,35,82" },
];

export const DEFAULT_ACCENT_ID = "green";
export const ACCENT_STORAGE_KEY = "crew.accent.v1";

export type AccentStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

function defaultStorage(): AccentStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function accentPreset(id: string): AccentPreset {
  return (
    ACCENTS.find((a) => a.id === id) ??
    ACCENTS.find((a) => a.id === DEFAULT_ACCENT_ID) ??
    ACCENTS[0]!
  );
}

export function loadAccent(
  storage: AccentStorage | null = defaultStorage(),
): string {
  try {
    const raw = storage?.getItem(ACCENT_STORAGE_KEY);
    if (raw && ACCENTS.some((a) => a.id === raw)) return raw;
  } catch {
    // Fall through to default.
  }
  return DEFAULT_ACCENT_ID;
}

export function saveAccent(
  id: string,
  storage: AccentStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(ACCENT_STORAGE_KEY, accentPreset(id).id);
  } catch {
    // Persistence is best-effort.
  }
}

/** Apply the accent to the document root (CSS variables do the rest). */
export function applyAccent(id: string): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.accent = accentPreset(id).id;
}
