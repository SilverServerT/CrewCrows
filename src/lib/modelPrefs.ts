/**
 * Model-picker preferences: a global "free only" filter flag and per-
 * connection favorite model lists (localStorage, device-local). Pure
 * helpers are storage-injectable for tests.
 */

export const MODEL_FREE_ONLY_KEY = "crew.models.freeOnly.v1";
export const MODEL_FAVORITES_KEY = "crew.models.favorites.v1";
export const MAX_FAVORITES_PER_CONNECTION = 24;

export type ModelFreeClass = "free" | "paid" | "unknown";
export type ModelOption = { id: string; free: ModelFreeClass };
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
  if (id === "cloudflare-ai") {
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
