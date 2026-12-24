import type { Channel, ChannelMode, ChannelPreset } from "../config";

/**
 * UI-only preset selector: `custom` stands for the name/type form (no card)
 * and is never stored on a channel. The stored ids are `ChannelPreset`.
 */
export type RoomPresetId = ChannelPreset | "custom";

export type RoomPresetDefinition = {
  id: RoomPresetId;
  label: string;
  defaultName: string;
  mode: ChannelMode;
  /** Decorative glyph, rendered aria-hidden next to the real label. */
  icon: string;
  description: string;
  disabled?: boolean;
  disabledReason?: string;
};

export type RoomPresetDraft = {
  name: string;
  mode: ChannelMode;
  preset: ChannelPreset;
};

export const ROOM_PRESETS: readonly RoomPresetDefinition[] = [
  {
    id: "game-night",
    label: "Game Night",
    defaultName: "Game Night",
    mode: "voice",
    icon: "🎮",
    description: "Voice-first hangout with screen share for games.",
  },
  {
    id: "watch-party",
    label: "Watch Party",
    defaultName: "Watch Party",
    mode: "video",
    icon: "📺",
    description: "Watch together on the big screen.",
    disabled: true,
    disabledReason:
      "Screen-share audio is video-only right now — coming soon",
  },
  {
    id: "build-room",
    label: "Build Room",
    defaultName: "Build Room",
    mode: "code",
    icon: "</>",
    description: "Code room with live preview and shared agent.",
  },
  {
    id: "image-gen",
    label: "ImageGen",
    defaultName: "ImageGen",
    mode: "video",
    icon: "🎨",
    description:
      "Room for AI image generation and sharing — chat, voice and camera available.",
  },
  {
    id: "custom",
    label: "Custom",
    defaultName: "",
    mode: "video",
    icon: "＋",
    description: "Pick a name and room type yourself.",
  },
];

const CHANNEL_PRESET_IDS: readonly ChannelPreset[] = [
  "game-night",
  "watch-party",
  "build-room",
  "image-gen",
];

export function isChannelPreset(value: unknown): value is ChannelPreset {
  return (
    typeof value === "string" &&
    (CHANNEL_PRESET_IDS as readonly string[]).includes(value)
  );
}

export function isRoomPresetId(value: unknown): value is RoomPresetId {
  return (
    value === "custom" ||
    (typeof value === "string" &&
      ROOM_PRESETS.some((preset) => preset.id === value))
  );
}

export function presetById(id: RoomPresetId): RoomPresetDefinition | undefined {
  return ROOM_PRESETS.find((preset) => preset.id === id);
}

function hasName(
  channels: Iterable<Pick<Channel, "name">>,
  name: string,
): boolean {
  const wanted = name.trim().toLowerCase();
  for (const channel of channels) {
    if (channel.name.trim().toLowerCase() === wanted) return true;
  }
  return false;
}

/**
 * Resolve a clickable preset into a concrete room. Disabled presets
 * (Watch Party) and the UI-only `custom` selector return null.
 *
 * Duplicate labels get a numeric suffix ("Game Night 2") so the visible
 * list never shows two identical names; the deterministic slug/id falls
 * out of uniqueRoomId on that name (`game-night-2`).
 */
export function createRoomFromPreset(
  presetId: RoomPresetId,
  existingChannels: Iterable<Pick<Channel, "id" | "name">>,
): RoomPresetDraft | null {
  if (presetId === "custom") return null;
  const preset = presetById(presetId);
  if (!preset || preset.disabled || !isChannelPreset(preset.id)) return null;
  const existing = [...existingChannels];
  let name = preset.defaultName;
  for (let n = 2; hasName(existing, name); n += 1) {
    name = `${preset.defaultName} ${n}`;
  }
  return {
    name,
    mode: preset.mode,
    preset: preset.id,
  };
}
