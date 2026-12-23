/**
 * Per-crew, per-device onboarding completion state.
 *
 * Stored in localStorage under "crew.onboarding.v1" as:
 *   { [crewId]: { version: 1, completedAt: number, skipped?: boolean } }
 *
 * Fail-soft: corrupt JSON, wrong shapes/versions and storage errors are
 * treated as "not done" (the wizard can simply show again); saving errors
 * are swallowed (best-effort persistence, never crashes the shell).
 */

export const ONBOARDING_STORAGE_KEY = "crew.onboarding.v1";
export const ONBOARDING_VERSION = 1;

export type OnboardingRecord = {
  version: number;
  completedAt: number;
  skipped?: boolean;
};

export type OnboardingStore = Record<string, OnboardingRecord>;

export type OnboardingStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

function defaultStorage(): OnboardingStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function isValidCrewId(crewId: unknown): crewId is string {
  return typeof crewId === "string" && crewId.trim().length > 0;
}

function isValidRecord(value: unknown): value is OnboardingRecord {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  if (r.version !== ONBOARDING_VERSION) return false;
  if (typeof r.completedAt !== "number" || !Number.isFinite(r.completedAt)) {
    return false;
  }
  if (r.completedAt <= 0) return false;
  if (r.skipped !== undefined && typeof r.skipped !== "boolean") return false;
  return true;
}

/** Load + validate the whole store; invalid entries are dropped. */
export function loadOnboardingStore(
  storage: OnboardingStorage | null = defaultStorage(),
): OnboardingStore {
  if (!storage) return {};
  let raw: string | null = null;
  try {
    raw = storage.getItem(ONBOARDING_STORAGE_KEY);
  } catch {
    return {};
  }
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out: OnboardingStore = {};
  for (const [crewId, value] of Object.entries(
    parsed as Record<string, unknown>,
  )) {
    if (!isValidCrewId(crewId)) continue;
    if (!isValidRecord(value)) continue;
    out[crewId] = {
      version: ONBOARDING_VERSION,
      completedAt: value.completedAt,
      ...(value.skipped === true ? { skipped: true } : {}),
    };
  }
  return out;
}

function saveOnboardingStore(
  store: OnboardingStore,
  storage: OnboardingStorage | null,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

/** True when this crew has a valid completed/skipped record on this device. */
export function isCrewOnboardingDone(
  storage: OnboardingStorage | null = defaultStorage(),
  crewId?: string,
): boolean {
  if (!isValidCrewId(crewId)) return false;
  const store = loadOnboardingStore(storage);
  return Object.prototype.hasOwnProperty.call(store, crewId);
}

/**
 * Mark a crew's onboarding as done (completed or skipped). Preserves other
 * crews' records. Returns the record written, or null if it could not be
 * saved (missing storage / invalid crew id / storage error).
 */
export function markCrewOnboardingDone(
  storage: OnboardingStorage | null = defaultStorage(),
  crewId?: string,
  options: { skipped?: boolean } = {},
  now: number = Date.now(),
): OnboardingRecord | null {
  if (!isValidCrewId(crewId)) return null;
  const record: OnboardingRecord = {
    version: ONBOARDING_VERSION,
    completedAt: Number.isFinite(now) && now > 0 ? now : Date.now(),
    ...(options.skipped === true ? { skipped: true } : {}),
  };
  const store = loadOnboardingStore(storage);
  store[crewId] = record;
  saveOnboardingStore(store, storage);
  return record;
}
