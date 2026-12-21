/**
 * Accent color presets. The CSS side lives in index.css
 * (:root[data-accent="…"] tokens); these values drive the injected
 * VDO stage theme (speaking outline, tile pill) which is built as a
 * string in src/lib/vdo.ts, and the background ramp (applyAccent tints
 * the deep/panel/elevated/hover tokens from the preset hue).
 */
import type { ResolvedTheme } from "./theme";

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

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: l * 100 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return { h, s: s * 100, l: l * 100 };
}

export function hslToHex(h: number, s: number, l: number): string {
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const lig = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = lig - c / 2;
  let rgb = [0, 0, 0];
  if (h < 60) rgb = [c, x, 0];
  else if (h < 120) rgb = [x, c, 0];
  else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c];
  else if (h < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  return (
    "#" +
    rgb
      .map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0"))
      .join("")
  );
}

/**
 * Background token ramp tinted by the preset hue. Dark/light ramps
 * mirror each other (same hue/saturation, inverted lightness steps).
 */
export function backgroundVarsFor(
  preset: AccentPreset,
  theme: ResolvedTheme,
): Record<string, string> {
  const { h, s } = hexToHsl(preset.accent);
  const sat = Math.max(14, Math.min(30, s * 0.45));
  const steps =
    theme === "dark"
      ? { deep: 10, panel: 15, elevated: 20, hover: 26, g1: 13, g2: 19, g3: 16 }
      : { deep: 90, panel: 94, elevated: 97, hover: 88, g1: 93, g2: 90, g3: 92 };
  return {
    "--bg-deep": hslToHex(h, sat, steps.deep),
    "--bg-panel": hslToHex(h, sat, steps.panel),
    "--bg-elevated": hslToHex(h, sat, steps.elevated),
    "--bg-hover": hslToHex(h, sat, steps.hover),
    "--bg-grad-1": hslToHex(h, sat, steps.g1),
    "--bg-grad-2": hslToHex(h, sat, steps.g2),
    "--bg-grad-3": hslToHex(h, sat, steps.g3),
    "--line": `rgba(${preset.rgb}, ${theme === "dark" ? 0.18 : 0.22})`,
  };
}

/**
 * Apply the accent to the document root: dataset for the static CSS
 * accent tokens, plus inline background vars tinted from the preset.
 */
export function applyAccent(id: string, theme: ResolvedTheme = "dark"): void {
  if (typeof document === "undefined") return;
  const preset = accentPreset(id);
  document.documentElement.dataset.accent = preset.id;
  const vars = backgroundVarsFor(preset, theme);
  for (const [key, value] of Object.entries(vars)) {
    document.documentElement.style.setProperty(key, value);
  }
}
