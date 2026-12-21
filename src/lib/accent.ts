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
  {
    id: "green",
    label: "Crow Green",
    accent: "#3dba8c",
    strong: "#2f9a74",
    light: "#4fd39f",
    rgb: "61,186,140",
  },
  {
    id: "ocean",
    label: "Ocean",
    accent: "#4da3e8",
    strong: "#2f7fc4",
    light: "#79c2ff",
    rgb: "77,163,232",
  },
  {
    id: "violet",
    label: "Violet",
    accent: "#9b7bea",
    strong: "#7a5ad6",
    light: "#bda6ff",
    rgb: "155,123,234",
  },
  {
    id: "amber",
    label: "Amber",
    accent: "#e8a33d",
    strong: "#c67f24",
    light: "#ffc46b",
    rgb: "232,163,61",
  },
  {
    id: "rose",
    label: "Rose",
    accent: "#e86a8a",
    strong: "#c74a68",
    light: "#ff9db4",
    rgb: "232,106,138",
  },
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
  return ACCENTS.find((a) => a.id === id) ?? ACCENTS[0]!;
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
