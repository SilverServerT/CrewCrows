import { LIVE_PREVIEW_TOPIC_RE } from "./livePreview";
import type { CrewStorage } from "./crews";
import { peerTime } from "./peerTime";

/**
 * Hotload builds v1 (docs/hotload-design.md): announce-and-follow over
 * a replica-per-device model. Each device's own main process serves
 * its local copy of a build dir on loopback; bytes travel via git
 * bind/sync only, never via this pipe. The envelope carries identity
 * (content-hash buildId) + display text only — never a URL or path.
 * Everything here is pure validation/parsing; hashing/serving lives in
 * electron/hotloadServer.cjs (the main process is authoritative for
 * buildId; the renderer only compares strings).
 */

export const HOT_BUILD_RE = /^[a-f0-9]{16}$/;
export const CREW_HOT_BUILD_FROM_MAX_LENGTH = 64;
export const CREW_HOT_BUILD_TITLE_MAX_LENGTH = 60;
export const HOT_FOLLOW_PREFS_KEY = "crew.hotbuild.v1";

export type CrewHotBuild = {
  /** Display name (spoofable on the unauthenticated pipe — inert text). */
  from: string;
  topic: string;
  buildId: string;
  title: string;
  action: "publish" | "unpublish";
  ts: number;
};

export type CrewHotViewing = {
  from: string;
  builder: string;
  topic: string;
};

export type HotBuildCard = {
  from: string;
  topic: string;
  buildId: string;
  title: string;
};

export function isValidBuildId(value: unknown): value is string {
  return typeof value === "string" && HOT_BUILD_RE.test(value);
}

export function buildIdMatches(a: unknown, b: unknown): boolean {
  return isValidBuildId(a) && isValidBuildId(b) && a === b;
}

export function shortBuildId(buildId: string): string {
  return buildId.length > 8 ? `${buildId.slice(0, 8)}…` : buildId;
}

function cleanFrom(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Build/validate a hot-build envelope. Core fields (from ≤64, topic
 * slug, buildId, action) must be valid or the result is null; title is
 * display-only and truncates to its cap instead of rejecting.
 */
export function buildCrewHotBuild(input: {
  from: string;
  topic: string;
  buildId: string;
  title?: string;
  action: "publish" | "unpublish";
  ts?: number;
}): CrewHotBuild | null {
  const from = cleanFrom(input?.from);
  if (!from || from.length > CREW_HOT_BUILD_FROM_MAX_LENGTH) return null;
  const topic = typeof input?.topic === "string" ? input.topic.trim() : "";
  if (!LIVE_PREVIEW_TOPIC_RE.test(topic)) return null;
  if (!isValidBuildId(input?.buildId)) return null;
  if (input?.action !== "publish" && input?.action !== "unpublish") return null;
  const title = (typeof input?.title === "string" ? input.title.trim() : "")
    .slice(0, CREW_HOT_BUILD_TITLE_MAX_LENGTH);
  const ts =
    typeof input?.ts === "number" && Number.isFinite(input.ts)
      ? input.ts
      : Date.now();
  return { from, topic, buildId: input.buildId, title, action: input.action, ts };
}

function unwrap(key: string, value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  for (const wrapper of ["dataReceived", "sendData"] as const) {
    const nested = obj[wrapper];
    if (nested && typeof nested === "object") {
      const inner = (nested as Record<string, unknown>)[key];
      if (inner !== undefined) return inner;
    }
  }
  if (obj[key] !== undefined) return obj[key];
  return value;
}

/** Parse an incoming crewHotBuild envelope (inner entry or any wrapper). */
export function parseCrewHotBuild(value: unknown): CrewHotBuild | null {
  const entry = unwrap("crewHotBuild", value);
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const e = entry as Record<string, unknown>;
  if (e.action !== "publish" && e.action !== "unpublish") return null;
  return buildCrewHotBuild({
    from: typeof e.from === "string" ? e.from : "",
    topic: typeof e.topic === "string" ? e.topic : "",
    buildId: typeof e.buildId === "string" ? e.buildId : "",
    title: typeof e.title === "string" ? e.title : undefined,
    action: e.action,
    ts: peerTime(e.ts),
  });
}

export function buildCrewHotViewing(input: {
  from: string;
  builder: string;
  topic: string;
}): CrewHotViewing | null {
  const from = cleanFrom(input?.from);
  const builder = cleanFrom(input?.builder);
  if (!from || from.length > CREW_HOT_BUILD_FROM_MAX_LENGTH) return null;
  if (!builder || builder.length > CREW_HOT_BUILD_FROM_MAX_LENGTH) return null;
  const topic = typeof input?.topic === "string" ? input.topic.trim() : "";
  if (!LIVE_PREVIEW_TOPIC_RE.test(topic)) return null;
  return { from, builder, topic };
}

export function parseCrewHotViewing(value: unknown): CrewHotViewing | null {
  const entry = unwrap("crewHotViewing", value);
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const e = entry as Record<string, unknown>;
  return buildCrewHotViewing({
    from: typeof e.from === "string" ? e.from : "",
    builder: typeof e.builder === "string" ? e.builder : "",
    topic: typeof e.topic === "string" ? e.topic : "",
  });
}

export function isValidHotBuildCard(value: unknown): value is HotBuildCard {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const c = value as Record<string, unknown>;
  const from = cleanFrom(c.from);
  return (
    Boolean(from) &&
    from.length <= CREW_HOT_BUILD_FROM_MAX_LENGTH &&
    typeof c.topic === "string" &&
    LIVE_PREVIEW_TOPIC_RE.test(c.topic) &&
    isValidBuildId(c.buildId) &&
    typeof c.title === "string" &&
    c.title.length <= CREW_HOT_BUILD_TITLE_MAX_LENGTH
  );
}

// ---------------------------------------------------------------------------
// Local state derivation (design §6 vocabulary, locally verified only)
// ---------------------------------------------------------------------------

export const HOT_BUILD_STATES = [
  "current",
  "paused-mismatch",
  "paused-diagnostic",
  "gone",
] as const;

export type HotBuildState = (typeof HOT_BUILD_STATES)[number];

/**
 * Derive a foreign build's state from the announcement + THIS device's
 * local facts. A mismatch is never "current": the announced buildId is
 * the head every comparison runs against.
 */
export function deriveHotBuildState(input: {
  announcedBuildId: string | null;
  localBuildId: string | null;
  hasLocal: boolean;
  gone?: boolean;
}): HotBuildState {
  if (input.gone) return "gone";
  if (!input.hasLocal || !input.localBuildId) return "paused-diagnostic";
  if (!input.announcedBuildId) return "paused-diagnostic";
  return buildIdMatches(input.announcedBuildId, input.localBuildId)
    ? "current"
    : "paused-mismatch";
}

export function hotBuildKey(from: string, topic: string): string {
  return `${from}:${topic}`;
}

export const DEV_HOT_TAB_ID = "dev";

export function ownHotTabId(topic: string): string {
  return `own:${topic}`;
}

export function foreignHotTabId(from: string, topic: string): string {
  return `hot:${from}:${topic}`;
}

// ---------------------------------------------------------------------------
// Follow preferences (crew.hotbuild.v1), load-validated like livePreview
// ---------------------------------------------------------------------------

export type HotFollowPrefs = {
  /** builderKey (`from:topic`) -> following? Default (absent) is off. */
  follow: Record<string, boolean>;
};

function defaultStorage(): CrewStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function cleanFollowMap(value: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    // Key is `from:topic`: from ≤64 + ':' + topic ≤64.
    if (key.length === 0 || key.length > 129) continue;
    if (typeof v !== "boolean") continue;
    out[key] = v;
  }
  return out;
}

export function loadHotFollowPrefs(
  storage: CrewStorage | null = defaultStorage(),
): HotFollowPrefs {
  try {
    const raw = storage?.getItem(HOT_FOLLOW_PREFS_KEY);
    if (!raw) return { follow: {} };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { follow: {} };
    }
    return { follow: cleanFollowMap(parsed.follow) };
  } catch {
    return { follow: {} };
  }
}

export function saveHotFollowPrefs(
  prefs: HotFollowPrefs,
  storage: CrewStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const follow = cleanFollowMap(prefs?.follow);
    if (Object.keys(follow).length === 0) {
      storage.removeItem(HOT_FOLLOW_PREFS_KEY);
    } else {
      storage.setItem(HOT_FOLLOW_PREFS_KEY, JSON.stringify({ follow }));
    }
  } catch {
    // Persistence is best-effort.
  }
}
