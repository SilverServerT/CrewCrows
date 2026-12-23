/**
 * Model-picker preferences: a global "free only" filter flag and per-
 * connection favorite model lists (localStorage, device-local). Pure
 * helpers are storage-injectable for tests.
 */

export const MODEL_FREE_ONLY_KEY = "crew.models.freeOnly.v1";
export const MODEL_FAVORITES_KEY = "crew.models.favorites.v1";
export const MAX_FAVORITES_PER_CONNECTION = 24;

export type ModelFreeClass = "free" | "paid" | "unknown";
export type ModelOption = { id: string; free: ModelFreeClass; label?: string };
export type ModelFavorites = Record<string, string[]>;

export type PrefStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

function defaultStorage(): PrefStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadFreeOnly(storage: PrefStorage | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(MODEL_FREE_ONLY_KEY);
    return raw === "1" || raw === "true";
  } catch {
    return false;
  }
}

export function saveFreeOnly(
  freeOnly: boolean,
  storage: PrefStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(MODEL_FREE_ONLY_KEY, freeOnly ? "1" : "0");
  } catch {
    // Persistence is best-effort.
  }
}

function cleanFavorites(value: unknown): ModelFavorites {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: ModelFavorites = {};
  for (const [connId, list] of Object.entries(value as Record<string, unknown>)) {
    if (!connId || !Array.isArray(list)) continue;
    const seen = new Set<string>();
    const models: string[] = [];
    for (const item of list) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      models.push(trimmed);
      if (models.length >= MAX_FAVORITES_PER_CONNECTION) break;
    }
    if (models.length > 0) out[connId] = models;
  }
  return out;
}

export function loadModelFavorites(
  storage: PrefStorage | null = defaultStorage(),
): ModelFavorites {
  if (!storage) return {};
  try {
    const raw = storage.getItem(MODEL_FAVORITES_KEY);
    if (!raw) return {};
    return cleanFavorites(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveModelFavorites(
  favorites: ModelFavorites,
  storage: PrefStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(MODEL_FAVORITES_KEY, JSON.stringify(cleanFavorites(favorites)));
  } catch {
    // Persistence is best-effort.
  }
}

export function isModelFavorite(
  favorites: ModelFavorites,
  connectionId: string,
  model: string,
): boolean {
  const needle = model.trim().toLowerCase();
  if (!needle) return false;
  return (favorites[connectionId] ?? []).some((m) => m.toLowerCase() === needle);
}

export function toggleModelFavorite(
  favorites: ModelFavorites,
  connectionId: string,
  model: string,
): ModelFavorites {
  const trimmed = model.trim();
  if (!connectionId || !trimmed) return favorites;
  const current = favorites[connectionId] ?? [];
  const exists = current.some((m) => m.toLowerCase() === trimmed.toLowerCase());
  let nextList: string[];
  if (exists) {
    nextList = current.filter((m) => m.toLowerCase() !== trimmed.toLowerCase());
  } else {
    nextList = [...current, trimmed].slice(-MAX_FAVORITES_PER_CONNECTION);
  }
  const next = { ...favorites };
  if (nextList.length > 0) next[connectionId] = nextList;
  else delete next[connectionId];
  return next;
}

const LOCAL_TEMPLATES = new Set(["ollama", "lm-studio", "llama-cpp", "vllm"]);

// Cloudflare Workers AI models documented as requiring a paid plan.
const CLOUDFLARE_PAID_ONLY = [
  /kimi-k2\.6/i,
  /kimi-k2\.7-code/i,
  /glm-5\.2/i,
  /glm-5\.3/i,
  /deepseek-v4/i,
  /inkling-2-small/i,
];

/**
 * Best-effort free/paid classification for model pickers:
 * - `:free` model variants are free (OpenRouter).
 * - Local templates are free (own hardware).
 * - OpenRouter models without `:free` are paid.
 * - Cloudflare Workers AI models run in the free daily neuron pool
 *   unless on Cloudflare's documented paid-only list.
 * - Other providers: unknown (free quotas are account/model-specific).
 */
export function classifyModelFree(
  model: string,
  templateId?: string | null,
): ModelFreeClass {
  const name = (model ?? "").trim();
  if (!name) return "unknown";
  if (/:free(?:\b|$)/i.test(name) || /^openrouter\/free$/i.test(name)) {
    return "free";
  }
  const id = templateId ?? "";
  if (LOCAL_TEMPLATES.has(id)) return "free";
  if (id === "openrouter") return "paid";
  if (id === "cloudflare-ai" || id === "cloudflare-image") {
    return CLOUDFLARE_PAID_ONLY.some((rx) => rx.test(name)) ? "paid" : "free";
  }
  return "unknown";
}

/** Filter fetched model options for the "free only" toggle (hides known-paid). */
export function filterModelOptions(
  options: ModelOption[],
  freeOnly: boolean,
): ModelOption[] {
  if (!freeOnly) return options;
  return options.filter((o) => o.free !== "paid");
}

// ---------------------------------------------------------------------------
// Model-list cache: per connection, 24h TTL, invalidated when the
// connection's URL/template (or whether it has a key) changes. Fetch
// models always refreshes from the provider.
// ---------------------------------------------------------------------------

export const MODEL_CACHE_KEY = "crew.models.cache.v1";
export const MODEL_CACHE_TTL_MS = 24 * 60 * 60_000;
const MODEL_CACHE_MAX_ENTRIES = 40;
const MODEL_CACHE_MAX_OPTIONS = 500;

export type ModelListCacheEntry = {
  sig: string;
  ts: number;
  options: ModelOption[];
};

export type ModelListCache = Record<string, ModelListCacheEntry>;

/** Cache key for a connection: URL + template + whether a key is saved. */
export function modelCacheSignature(
  conn: { url: string; templateId?: string },
  hasSecret: boolean,
): string {
  return `${conn.url}\u0000${conn.templateId ?? ""}\u0000${hasSecret ? "key" : "nokey"}`;
}

function cleanCache(raw: unknown): ModelListCache {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: ModelListCache = {};
  for (const [connId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!connId || !value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    if (typeof v.sig !== "string" || typeof v.ts !== "number") continue;
    if (!Array.isArray(v.options)) continue;
    const options: ModelOption[] = [];
    for (const item of v.options) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      const free = rec.free === "free" || rec.free === "paid" ? rec.free : "unknown";
      if (!id) continue;
      options.push({ id, free });
      if (options.length >= MODEL_CACHE_MAX_OPTIONS) break;
    }
    if (options.length === 0) continue;
    out[connId] = { sig: v.sig, ts: v.ts, options };
  }
  return out;
}

function loadModelCache(storage: PrefStorage | null): ModelListCache {
  if (!storage) return {};
  try {
    const raw = storage.getItem(MODEL_CACHE_KEY);
    if (!raw) return {};
    return cleanCache(JSON.parse(raw));
  } catch {
    return {};
  }
}

function saveModelCache(cache: ModelListCache, storage: PrefStorage | null): void {
  if (!storage) return;
  try {
    storage.setItem(MODEL_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Persistence is best-effort.
  }
}

/** Fresh cached options for a connection, or null when missing/expired/stale. */
export function loadCachedModelOptions(
  connectionId: string,
  sig: string,
  storage: PrefStorage | null = defaultStorage(),
  now: number = Date.now(),
  ttlMs: number = MODEL_CACHE_TTL_MS,
): { options: ModelOption[]; ts: number } | null {
  const entry = loadModelCache(storage)[connectionId];
  if (!entry) return null;
  if (entry.sig !== sig) return null;
  if (now - entry.ts > ttlMs || entry.ts > now + 60_000) return null;
  return { options: entry.options, ts: entry.ts };
}

export function saveCachedModelOptions(
  connectionId: string,
  sig: string,
  options: ModelOption[],
  storage: PrefStorage | null = defaultStorage(),
  now: number = Date.now(),
): void {
  if (!connectionId || options.length === 0) return;
  const cache = loadModelCache(storage);
  cache[connectionId] = {
    sig,
    ts: now,
    options: options.slice(0, MODEL_CACHE_MAX_OPTIONS),
  };
  // Bound the number of cached connections (drop oldest).
  const entries = Object.entries(cache);
  if (entries.length > MODEL_CACHE_MAX_ENTRIES) {
    entries.sort((a, b) => a[1].ts - b[1].ts);
    for (const [key] of entries.slice(0, entries.length - MODEL_CACHE_MAX_ENTRIES)) {
      delete cache[key];
    }
  }
  saveModelCache(cache, storage);
}
