// The owner's layout and video quality, and how they are stored.

/**
 * The embedded video Stack uses the iframe layout API. Other mixer
 * presets and standalone links use CSS grid overrides on #gridlayout.
 */
export const LAYOUT_PRESETS = [
  { id: "stack", label: "Stack" },
  { id: "grid", label: "Grid 2\u00d72" },
  { id: "row", label: "Single row" },
  { id: "tiles", label: "Tiles" },
] as const;

export type LayoutPresetId = (typeof LAYOUT_PRESETS)[number]["id"];

export const DEFAULT_LAYOUT_PRESET: LayoutPresetId = "stack";

export const LAYOUT_PRESET_STORAGE_KEY = "crew.layoutPreset.v1";

export type LayoutStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

function layoutDefaultStorage(): LayoutStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Capture-quality tiers (publisher side): capture size and the most we send
 * per viewer. Viewers ask for their share of ROOM_RECEIVE_KBPS, so 1080p
 * reaches at most 1210 per viewer. VDO's `quality` param is
 * inverted: 0 = up to 1080p, 1 = 720p, 2 = 360p (verified in live
 * lib.js). Default 720p balanced, unchanged from pre-setting era.
 */
export const VIDEO_QUALITIES = [
  {
    id: "1080p",
    label: "1080p (high)",
    quality: "0",
    ovb: "2500",
    mvb: "3000",
    rbr: "2500",
  },
  {
    id: "720p",
    label: "720p (balanced)",
    quality: "1",
    ovb: "1000",
    mvb: "1200",
    rbr: "1000",
  },
  {
    id: "360p",
    label: "360p (low)",
    quality: "2",
    ovb: "500",
    mvb: "600",
    rbr: "500",
  },
] as const;

export type VideoQualityId = (typeof VIDEO_QUALITIES)[number]["id"];

export const DEFAULT_VIDEO_QUALITY: VideoQualityId = "720p";

export const VIDEO_QUALITY_STORAGE_KEY = "crew.videoQuality.v1";

export function videoQualityPreset(
  id: string | undefined,
): (typeof VIDEO_QUALITIES)[number] {
  return (
    VIDEO_QUALITIES.find((q) => q.id === id) ??
    VIDEO_QUALITIES.find((q) => q.id === DEFAULT_VIDEO_QUALITY)!
  );
}

export function loadVideoQuality(
  storage: LayoutStorage | null = layoutDefaultStorage(),
): VideoQualityId {
  try {
    const raw = storage?.getItem(VIDEO_QUALITY_STORAGE_KEY);
    if (raw && VIDEO_QUALITIES.some((q) => q.id === raw)) {
      return raw as VideoQualityId;
    }
  } catch {
    // Fall through to default.
  }
  return DEFAULT_VIDEO_QUALITY;
}

export function saveVideoQuality(
  id: string,
  storage: LayoutStorage | null = layoutDefaultStorage(),
): void {
  if (!storage) return;
  try {
    const valid = VIDEO_QUALITIES.some((q) => q.id === id)
      ? (id as VideoQualityId)
      : DEFAULT_VIDEO_QUALITY;
    storage.setItem(VIDEO_QUALITY_STORAGE_KEY, valid);
  } catch {
    // Persistence is best-effort.
  }
}

export function loadLayoutPreset(
  storage: LayoutStorage | null = layoutDefaultStorage(),
): LayoutPresetId {
  try {
    const raw = storage?.getItem(LAYOUT_PRESET_STORAGE_KEY);
    if (raw && LAYOUT_PRESETS.some((p) => p.id === raw)) {
      return raw as LayoutPresetId;
    }
  } catch {
    // Fall through to default.
  }
  return DEFAULT_LAYOUT_PRESET;
}

export function saveLayoutPreset(
  id: string,
  storage: LayoutStorage | null = layoutDefaultStorage(),
): void {
  if (!storage) return;
  try {
    const valid = LAYOUT_PRESETS.some((p) => p.id === id)
      ? id
      : DEFAULT_LAYOUT_PRESET;
    storage.setItem(LAYOUT_PRESET_STORAGE_KEY, valid);
  } catch {
    // Persistence is best-effort.
  }
}
