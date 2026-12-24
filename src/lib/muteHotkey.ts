/**
 * Mute hotkey settings + accelerator capture/matching helpers.
 * The global toggle is registered in Electron main via globalShortcut;
 * while the Crew window is focused the same shortcut acts as hold-to-talk
 * in the renderer (keydown = talk, keyup/blur = release).
 */

export const MUTE_HOTKEY_STORAGE_KEY = "crew.muteHotkey.v1";
export const DEFAULT_MUTE_ACCELERATOR = "CommandOrControl+Shift+M";

export type MuteHotkeySettings = {
  enabled: boolean;
  accelerator: string;
};

export type MuteHotkeyStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

/**
 * After losing focus mid-hold the keys may still be down, and the first
 * auto-repeat can take over a second to reach the global shortcut.
 */
export const HOLD_INTERRUPT_GUARD_MS = 1500;

/** Whether a global hotkey trigger acts. Doubtful ones may mute, never unmute. */
export function shouldApplyHotkeyToggle(opts: {
  now: number;
  guardUntil: number;
  micLive: boolean;
  muteOnly: boolean;
}): boolean {
  return opts.micLive || !(opts.muteOnly || opts.now < opts.guardUntil);
}

type KeyboardLike = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};

const MODIFIER_TOKENS = new Set([
  "CommandOrControl",
  "Command",
  "Cmd",
  "Control",
  "Ctrl",
  "Alt",
  "Option",
  "AltGr",
  "Shift",
  "Super",
  "Meta",
]);

const SPECIAL_KEY_ALIASES: Record<string, string> = {
  " ": "Space",
  Spacebar: "Space",
  Enter: "Return",
  Esc: "Escape",
  Del: "Delete",
};

const RECORDABLE_NAMED_KEYS = new Set([
  "Space",
  "Return",
  "Tab",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Up",
  "Down",
  "Left",
  "Right",
]);

function canonicalKey(raw: string): string {
  const key = typeof raw === "string" ? raw : "";
  if (!key) return "";
  const alias = SPECIAL_KEY_ALIASES[key];
  if (alias) return alias;
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(key)) return key.toUpperCase();
  if (key.length === 1 && /[a-z0-9]/i.test(key)) return key.toUpperCase();
  if (RECORDABLE_NAMED_KEYS.has(key)) return key;
  return "";
}

/** Validate/normalize a stored Electron accelerator string. */
export function normalizeAccelerator(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 80 || /[\r\n\0]/.test(trimmed)) return null;
  const rawTokens = trimmed.split("+").map((t) => t.trim());
  if (rawTokens.some((t) => !t)) return null;
  const keyRaw = rawTokens[rawTokens.length - 1] ?? "";
  const key = canonicalKey(keyRaw);
  if (!key) return null;
  const modifiers: string[] = [];
  for (const token of rawTokens.slice(0, -1)) {
    if (!MODIFIER_TOKENS.has(token)) return null;
    const normalized =
      token === "Cmd" ? "Command" : token === "Ctrl" ? "Control" : token === "Option" ? "Alt" : token;
    if (!modifiers.includes(normalized)) modifiers.push(normalized);
  }
  if (modifiers.length === 0 && !/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) {
    return null;
  }
  return [...modifiers, key].join("+");
}

export function formatAccelerator(accelerator: string): string {
  const normalized = normalizeAccelerator(accelerator) ?? accelerator;
  return normalized
    .split("+")
    .map((token) => {
      if (token === "CommandOrControl") return "Ctrl";
      if (token === "Control") return "Ctrl";
      if (token === "Command") return "Cmd";
      if (token === "Return") return "Enter";
      return token;
    })
    .join("+");
}

export function keyEventToAccelerator(event: KeyboardLike): string | null {
  if (!event) return null;
  const key = canonicalKey(event.key);
  if (!key || MODIFIER_TOKENS.has(event.key)) return null;
  const modifiers: string[] = [];
  if (event.ctrlKey) modifiers.push("Control");
  if (event.metaKey) modifiers.push("Command");
  if (event.altKey) modifiers.push("Alt");
  if (event.shiftKey) modifiers.push("Shift");
  if (modifiers.length === 0 && !/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) {
    return null;
  }
  return [...modifiers, key].join("+");
}

export function matchesAccelerator(
  event: KeyboardLike,
  accelerator: string,
): boolean {
  const normalized = normalizeAccelerator(accelerator);
  if (!normalized || !event) return false;
  const tokens = normalized.split("+");
  const key = tokens[tokens.length - 1];
  const mods = tokens.slice(0, -1);
  const keyMatches = canonicalKey(event.key) === key;
  if (!keyMatches) return false;
  const wantsCtrlOrMeta = mods.includes("CommandOrControl");
  const wantsCtrl = mods.includes("Control");
  const wantsMeta = mods.includes("Command");
  const wantsAlt = mods.includes("Alt");
  const wantsShift = mods.includes("Shift");
  if (wantsCtrlOrMeta) {
    if (!event.ctrlKey && !event.metaKey) return false;
  } else {
    if (wantsCtrl !== event.ctrlKey) return false;
    if (wantsMeta !== event.metaKey) return false;
  }
  if (wantsAlt !== event.altKey) return false;
  if (wantsShift !== event.shiftKey) return false;
  return true;
}

/** True when a keyup should release an active hold-to-talk shortcut. */
export function isAcceleratorReleaseKey(
  event: { key: string },
  accelerator: string,
): boolean {
  const normalized = normalizeAccelerator(accelerator);
  if (!normalized || !event) return false;
  const tokens = normalized.split("+");
  const key = tokens[tokens.length - 1] ?? "";
  const eventKey = typeof event.key === "string" ? event.key : "";
  if (canonicalKey(eventKey) === key) return true;
  return [
    "Control",
    "Shift",
    "Alt",
    "Meta",
    "OS",
  ].includes(eventKey);
}

export function sanitizeMuteHotkeySettings(value: unknown): MuteHotkeySettings {
  const raw =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const enabled = raw.enabled === true;
  const normalized =
    normalizeAccelerator(raw.accelerator) ?? DEFAULT_MUTE_ACCELERATOR;
  return { enabled, accelerator: normalized };
}

export function loadMuteHotkeySettings(
  storage: MuteHotkeyStorage | null = (() => {
    try {
      return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
      return null;
    }
  })(),
): MuteHotkeySettings {
  if (!storage) return sanitizeMuteHotkeySettings(null);
  try {
    const raw = storage.getItem(MUTE_HOTKEY_STORAGE_KEY);
    if (!raw) return sanitizeMuteHotkeySettings(null);
    return sanitizeMuteHotkeySettings(JSON.parse(raw));
  } catch {
    return sanitizeMuteHotkeySettings(null);
  }
}

export function saveMuteHotkeySettings(
  settings: unknown,
  storage: MuteHotkeyStorage | null = (() => {
    try {
      return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
      return null;
    }
  })(),
): MuteHotkeySettings {
  const clean = sanitizeMuteHotkeySettings(settings);
  if (storage) {
    try {
      storage.setItem(MUTE_HOTKEY_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // Best effort.
    }
  }
  return clean;
}
