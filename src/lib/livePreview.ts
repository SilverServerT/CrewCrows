import type { CrewStorage } from "./crews";

/**
 * Generic "live panel" helpers for `code` channels: a user-supplied
 * dev-server preview URL (their own Ship/Vite/etc. server, never
 * fetched or spawned by Crew) plus a topic slug, persisted locally
 * like whisper settings (see ./whisper.ts). Presence rides the VDO
 * sendData pipe as `{ crewLivePresence: { from, topic, head, state } }`.
 * Everything here is pure validation/parsing — no fetch, no process
 * spawning, no file access.
 */

export type LivePreviewSettings = {
  /** Dev-server URL to embed, or "" when unset. */
  url: string;
  /** Topic slug peers announce presence under, or "" when unset. */
  topic: string;
  /** Local head label (short sha / branch) announced in presence, or "". */
  head: string;
};

export const LIVE_PREVIEW_SETTINGS_KEY = "crew.livepreview.v1";
export const LIVE_PREVIEW_URL_MAX_LENGTH = 2048;
/** Topic slug: lowercase start, then lowercase/digits/`/`/`_`/`-`, ≤64 chars total. */
export const LIVE_PREVIEW_TOPIC_RE = /^[a-z0-9][a-z0-9/_-]{0,63}$/;
/** Head label: branch/sha-ish token, ≤128 chars (same cap as envelope head). */
export const LIVE_PREVIEW_HEAD_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;
/** Max sender display name in a presence envelope. */
export const CREW_LIVE_PRESENCE_FROM_MAX_LENGTH = 64;
/** Max `head` (commit/branch label) in a presence envelope. */
export const CREW_LIVE_PRESENCE_HEAD_MAX_LENGTH = 128;

const ALLOWED_URL_PROTOCOLS = new Set(["http:", "https:"]);

function defaultStorage(): CrewStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export type LivePreviewValidation<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

/**
 * http/https only, host required, no embedded credentials, ≤2048 chars.
 * An empty (whitespace-only) input validates to "" so the settings form
 * can clear a previously saved preview.
 */
export function validateLivePreviewUrl(
  url: string,
): LivePreviewValidation<string> {
  const raw = typeof url === "string" ? url.trim() : "";
  if (!raw) return { ok: true, value: "" };
  if (raw.length > LIVE_PREVIEW_URL_MAX_LENGTH) {
    return {
      ok: false,
      error: `Preview URL is too long (max ${LIVE_PREVIEW_URL_MAX_LENGTH} chars).`,
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: "That doesn't look like a valid URL." };
  }
  if (!ALLOWED_URL_PROTOCOLS.has(parsed.protocol)) {
    return { ok: false, error: "Preview URL must be http:// or https://." };
  }
  if (!parsed.hostname) {
    return { ok: false, error: "Preview URL needs a host." };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: "Preview URLs with embedded credentials aren't allowed.",
    };
  }
  return { ok: true, value: parsed.href };
}

/**
 * Topic slug must match ^[a-z0-9][a-z0-9/_-]{0,63}$.
 * An empty input validates to "" (topic unset); anything else that
 * does not match (including >64 chars) is rejected, not normalised.
 */
export function validateTopicSlug(
  topic: string,
): LivePreviewValidation<string> {
  const raw = typeof topic === "string" ? topic.trim() : "";
  if (!raw) return { ok: true, value: "" };
  if (!LIVE_PREVIEW_TOPIC_RE.test(raw)) {
    return {
      ok: false,
      error:
        "Topic must start with a lowercase letter or digit, then only lowercase letters, digits, /, _ or - (max 64 chars).",
    };
  }
  return { ok: true, value: raw };
}

/**
 * Head label (short sha or branch name). Empty validates to "" (unset);
 * anything else must match LIVE_PREVIEW_HEAD_RE.
 */
export function validateLivePreviewHead(
  head: string,
): LivePreviewValidation<string> {
  const raw = typeof head === "string" ? head.trim() : "";
  if (!raw) return { ok: true, value: "" };
  if (!LIVE_PREVIEW_HEAD_RE.test(raw)) {
    return {
      ok: false,
      error:
        "Head must be a short commit or branch label (letters, digits, . _ / -, max 128 chars).",
    };
  }
  return { ok: true, value: raw };
}

export function validateLivePreviewSettings(
  settings: LivePreviewSettings,
): LivePreviewValidation<LivePreviewSettings> {
  const url = validateLivePreviewUrl(settings.url);
  if (!url.ok) return url;
  const topic = validateTopicSlug(settings.topic);
  if (!topic.ok) return topic;
  const head = validateLivePreviewHead(settings.head ?? "");
  if (!head.ok) return head;
  return {
    ok: true,
    value: { url: url.value, topic: topic.value, head: head.value },
  };
}

const EMPTY_SETTINGS: LivePreviewSettings = { url: "", topic: "", head: "" };

export function loadLivePreviewSettings(
  storage: CrewStorage | null = defaultStorage(),
): LivePreviewSettings {
  try {
    const raw = storage?.getItem(LIVE_PREVIEW_SETTINGS_KEY);
    if (!raw) return { ...EMPTY_SETTINGS };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...EMPTY_SETTINGS };
    }
    // Invalid stored fields drop to unset rather than failing the load:
    // a tampered/legacy value must never reach the preview iframe.
    const url = validateLivePreviewUrl(
      typeof parsed.url === "string" ? parsed.url : "",
    );
    const topic = validateTopicSlug(
      typeof parsed.topic === "string" ? parsed.topic : "",
    );
    const head = validateLivePreviewHead(
      typeof parsed.head === "string" ? parsed.head : "",
    );
    return {
      url: url.ok ? url.value : "",
      topic: topic.ok ? topic.value : "",
      head: head.ok ? head.value : "",
    };
  } catch {
    return { ...EMPTY_SETTINGS };
  }
}

export function saveLivePreviewSettings(
  settings: LivePreviewSettings,
  storage: CrewStorage | null = defaultStorage(),
): LivePreviewValidation<LivePreviewSettings> {
  const checked = validateLivePreviewSettings(settings);
  if (!checked.ok || !storage) return checked;
  try {
    if (!checked.value.url && !checked.value.topic && !checked.value.head) {
      storage.removeItem(LIVE_PREVIEW_SETTINGS_KEY);
    } else {
      storage.setItem(LIVE_PREVIEW_SETTINGS_KEY, JSON.stringify(checked.value));
    }
  } catch {
    // Persistence is best-effort.
  }
  return checked;
}

// ---------------------------------------------------------------------------
// Presence envelope: sendData { crewLivePresence: { from, topic, head, state } }
// ---------------------------------------------------------------------------

export const CREW_LIVE_PRESENCE_STATES = [
  "current",
  "paused-conflict",
  "paused-diagnostic",
  "gone",
  "undone",
  "unknown",
] as const;

export type CrewLivePresenceState = (typeof CREW_LIVE_PRESENCE_STATES)[number];

export type CrewLivePresence = {
  from: string;
  topic: string;
  head: string;
  state: CrewLivePresenceState;
  /** True while this peer publishes a screen/window share (dedicated screen guest). */
  sharing?: boolean;
};

const PRESENCE_STATES: ReadonlySet<string> = new Set(CREW_LIVE_PRESENCE_STATES);

function presenceState(value: unknown): CrewLivePresenceState {
  return typeof value === "string" &&
    PRESENCE_STATES.has(value)
    ? (value as CrewLivePresenceState)
    : "unknown";
}

/**
 * Validate/build a presence entry. Returns null (rejects) when `from`
 * is missing/blank/over-long or `topic` is not a valid slug (including
 * over 64 chars); `head` may be "" but must not exceed its cap. An
 * unrecognised/missing `state` degrades to "unknown" rather than
 * dropping the whole envelope.
 */
export function buildCrewLivePresence(input: {
  from: string;
  topic: string;
  head: string;
  state: CrewLivePresenceState;
  sharing?: boolean;
}): CrewLivePresence | null {
  const from = typeof input?.from === "string" ? input.from.trim() : "";
  if (!from || from.length > CREW_LIVE_PRESENCE_FROM_MAX_LENGTH) return null;
  const topic = typeof input?.topic === "string" ? input.topic.trim() : "";
  if (!LIVE_PREVIEW_TOPIC_RE.test(topic)) return null;
  const head = typeof input?.head === "string" ? input.head : "";
  if (head.length > CREW_LIVE_PRESENCE_HEAD_MAX_LENGTH) return null;
  return {
    from,
    topic,
    head,
    state: presenceState(input?.state),
    ...(input?.sharing === true ? { sharing: true } : {}),
  };
}

function unwrapPresence(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  // Full pipe payloads: { dataReceived: { crewLivePresence } } or the
  // sender-side { sendData: { crewLivePresence } } shape.
  for (const key of ["dataReceived", "sendData"] as const) {
    const nested = obj[key];
    if (nested && typeof nested === "object") {
      const inner = (nested as Record<string, unknown>).crewLivePresence;
      if (inner !== undefined) return inner;
    }
  }
  if (obj.crewLivePresence !== undefined) return obj.crewLivePresence;
  return value;
}

/**
 * Parse an incoming presence envelope. Accepts the inner entry
 * `{ from, topic, head, state }` or any wrapper carrying it under
 * `crewLivePresence` (see unwrapPresence). Same caps/rejections as
 * buildCrewLivePresence; non-objects and over-long fields yield null.
 */
export function parseCrewLivePresence(value: unknown): CrewLivePresence | null {
  const entry = unwrapPresence(value);
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const e = entry as Record<string, unknown>;
  return buildCrewLivePresence({
    from: typeof e.from === "string" ? e.from : "",
    topic: typeof e.topic === "string" ? e.topic : "",
    head: typeof e.head === "string" ? e.head : "",
    state: presenceState(e.state),
    sharing: e.sharing === true,
  });
}
