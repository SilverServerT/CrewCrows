/**
 * What a picture costs, and the remembered "always OK" answer for paid or
 * unclear ones (localStorage, device-local, storage-injectable for tests).
 */
import type { PrefStorage } from "./modelPrefs";

export type PictureCostKind = "free" | "daily" | "paid" | "unknown";
export type PictureCost = { kind: PictureCostKind; usd?: number; label: string };

const CONSENT_KEY = "crew.pictures.alwaysOk.v1";
const MAX_CONSENTS = 100;

// Checked 2026-12-24. Approximate US dollars per picture and free daily models,
// from the providers' pricing pages; they can change at any time.
const PRICES = {
  geminiUsd: new Map<string, number>([
    ["gemini-3.1-flash-lite-image", 0.034],
    ["gemini-3.1-flash-image", 0.067],
    ["gemini-3-pro-image", 0.134],
    ["gemini-2.5-flash-image", 0.039],
  ]),
  cloudflareDaily: [
    "@cf/black-forest-labs/flux-1-schnell",
    "@cf/black-forest-labs/flux-2-klein-4b",
  ],
};

const UNKNOWN: PictureCost = { kind: "unknown", label: "Not sure if this is free" };

export function pictureCost(
  templateId: string | null | undefined,
  model: string,
): PictureCost {
  const name = model.trim();
  switch (templateId) {
    case "comfyui-image":
      return { kind: "free", label: "Free, on your own computer" };
    case "cloudflare-image":
    case "cloudflare-ai":
      return PRICES.cloudflareDaily.some((prefix) => name.startsWith(prefix))
        ? { kind: "daily", label: "Free daily amount, shared with text" }
        : { ...UNKNOWN };
    case "gemini-image":
    case "gemini": {
      const usd = PRICES.geminiUsd.get(name);
      if (usd === undefined) return { kind: "paid", label: "Paid, price not known" };
      const cents = Math.round(usd * 100);
      return { kind: "paid", usd, label: `Paid, about ${cents} cents each` };
    }
    default:
      return { ...UNKNOWN };
  }
}

export function needsPictureConsent(cost: PictureCost): boolean {
  return cost.kind === "paid" || cost.kind === "unknown";
}

/** [connection id, model], oldest first. */
type Consent = readonly [string, string];

function defaultStorage(): PrefStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function isConsent(value: unknown): value is Consent {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((part) => typeof part === "string" && part !== "")
  );
}

function loadConsents(storage: PrefStorage | null): Consent[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(CONSENT_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isConsent).slice(-MAX_CONSENTS) : [];
  } catch {
    // Damaged or unreadable data means no consent: ask again.
    return [];
  }
}

function storeConsents(consents: Consent[], storage: PrefStorage | null): void {
  try {
    storage?.setItem(CONSENT_KEY, JSON.stringify(consents));
  } catch {
    // Best-effort: if it cannot be saved, the question comes again.
  }
}

export function hasPictureConsent(
  connectionId: string,
  model: string,
  storage: PrefStorage | null = defaultStorage(),
): boolean {
  const name = model.trim();
  return loadConsents(storage).some(([id, m]) => id === connectionId && m === name);
}

/** One model per connection: saving replaces the earlier answer. */
export function savePictureConsent(
  connectionId: string,
  model: string,
  storage: PrefStorage | null = defaultStorage(),
): void {
  const name = model.trim();
  if (!connectionId || !name) return;
  const others = loadConsents(storage).filter(([id]) => id !== connectionId);
  const next: Consent[] = [...others, [connectionId, name]];
  storeConsents(next.slice(-MAX_CONSENTS), storage);
}

export function clearPictureConsent(
  connectionId: string,
  storage: PrefStorage | null = defaultStorage(),
): void {
  const others = loadConsents(storage).filter(([id]) => id !== connectionId);
  storeConsents(others, storage);
}
