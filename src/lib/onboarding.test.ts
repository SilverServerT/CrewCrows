import { describe, expect, it } from "vitest";
import {
  isCrewOnboardingDone,
  loadOnboardingStore,
  markCrewOnboardingDone,
  ONBOARDING_STORAGE_KEY,
  ONBOARDING_VERSION,
  type OnboardingStorage,
} from "./onboarding";

function fakeStorage(initial: Record<string, string> = {}): OnboardingStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

function throwingStorage(): OnboardingStorage {
  return {
    getItem: () => {
      throw new Error("read blocked");
    },
    setItem: () => {
      throw new Error("write blocked");
    },
  };
}

describe("onboarding storage", () => {
  it("exposes the stable key and version", () => {
    expect(ONBOARDING_STORAGE_KEY).toBe("crew.onboarding.v1");
    expect(ONBOARDING_VERSION).toBe(1);
  });

  it("treats missing or empty state as not done", () => {
    expect(isCrewOnboardingDone(fakeStorage(), "crew-a")).toBe(false);
    expect(isCrewOnboardingDone(null, "crew-a")).toBe(false);
    expect(isCrewOnboardingDone(fakeStorage(), "")).toBe(false);
    expect(isCrewOnboardingDone(fakeStorage(), undefined)).toBe(false);
  });

  it("marks a crew done and round-trips the record", () => {
    const storage = fakeStorage();
    const record = markCrewOnboardingDone(storage, "crew-a", {}, 123456);
    expect(record).toEqual({
      version: 1,
      completedAt: 123456,
    });
    expect(isCrewOnboardingDone(storage, "crew-a")).toBe(true);
    expect(isCrewOnboardingDone(storage, "crew-b")).toBe(false);
    expect(loadOnboardingStore(storage)).toEqual({
      "crew-a": { version: 1, completedAt: 123456 },
    });
  });

  it("persists skipped as an optional flag and preserves other crews", () => {
    const storage = fakeStorage();
    markCrewOnboardingDone(storage, "crew-a", {}, 100);
    const skipped = markCrewOnboardingDone(storage, "crew-b", { skipped: true }, 200);
    expect(skipped).toEqual({ version: 1, completedAt: 200, skipped: true });
    expect(loadOnboardingStore(storage)).toEqual({
      "crew-a": { version: 1, completedAt: 100 },
      "crew-b": { version: 1, completedAt: 200, skipped: true },
    });
    expect(isCrewOnboardingDone(storage, "crew-a")).toBe(true);
    expect(isCrewOnboardingDone(storage, "crew-b")).toBe(true);
  });

  it("drops corrupt JSON, invalid shapes and wrong versions", () => {
    const corrupt = fakeStorage({ [ONBOARDING_STORAGE_KEY]: "{nope" });
    expect(loadOnboardingStore(corrupt)).toEqual({});
    expect(isCrewOnboardingDone(corrupt, "crew-a")).toBe(false);

    const array = fakeStorage({ [ONBOARDING_STORAGE_KEY]: "[]" });
    expect(loadOnboardingStore(array)).toEqual({});

    const mixed = fakeStorage({
      [ONBOARDING_STORAGE_KEY]: JSON.stringify({
        ok: { version: 1, completedAt: 42 },
        skipped: { version: 1, completedAt: 43, skipped: true },
        wrongVersion: { version: 2, completedAt: 44 },
        noTime: { version: 1 },
        zeroTime: { version: 1, completedAt: 0 },
        badTime: { version: 1, completedAt: "soon" },
        badSkipped: { version: 1, completedAt: 45, skipped: "yes" },
        "": { version: 1, completedAt: 46 },
        nullEntry: null,
      }),
    });
    expect(loadOnboardingStore(mixed)).toEqual({
      ok: { version: 1, completedAt: 42 },
      skipped: { version: 1, completedAt: 43, skipped: true },
    });
    expect(isCrewOnboardingDone(mixed, "ok")).toBe(true);
    expect(isCrewOnboardingDone(mixed, "wrongVersion")).toBe(false);
  });

  it("fails soft when storage throws or is unavailable", () => {
    const bad = throwingStorage();
    expect(loadOnboardingStore(bad)).toEqual({});
    expect(isCrewOnboardingDone(bad, "crew-a")).toBe(false);
    expect(markCrewOnboardingDone(bad, "crew-a")).not.toBeNull();
    expect(markCrewOnboardingDone(fakeStorage(), "")).toBeNull();
  });

  it("overwrites an existing record with the new timestamp", () => {
    const storage = fakeStorage();
    markCrewOnboardingDone(storage, "crew-a", { skipped: true }, 111);
    markCrewOnboardingDone(storage, "crew-a", {}, 222);
    expect(loadOnboardingStore(storage)["crew-a"]).toEqual({
      version: 1,
      completedAt: 222,
    });
  });
});
