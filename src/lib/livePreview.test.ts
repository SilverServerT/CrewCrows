import { describe, expect, it } from "vitest";
import {
  LIVE_PREVIEW_SETTINGS_KEY,
  buildCrewLivePresence,
  loadLivePreviewSettings,
  parseCrewLivePresence,
  saveLivePreviewSettings,
  validateLivePreviewUrl,
  validateTopicSlug,
  type CrewLivePresence,
} from "./livePreview";
import type { CrewStorage } from "./crews";

function fakeStorage(initial: Record<string, string> = {}): CrewStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe("validateLivePreviewUrl", () => {
  it("accepts http/https URLs with a host", () => {
    expect(validateLivePreviewUrl("http://localhost:5173")).toEqual({
      ok: true,
      value: "http://localhost:5173/",
    });
    expect(validateLivePreviewUrl(" https://dev.example.com/app?x=1 ")).toEqual(
      {
        ok: true,
        value: "https://dev.example.com/app?x=1",
      },
    );
  });

  it("treats empty input as unset", () => {
    expect(validateLivePreviewUrl("")).toEqual({ ok: true, value: "" });
    expect(validateLivePreviewUrl("   ")).toEqual({ ok: true, value: "" });
  });

  it("rejects non-http schemes, missing hosts, and junk", () => {
    expect(validateLivePreviewUrl("ftp://localhost:5173").ok).toBe(false);
    expect(validateLivePreviewUrl("javascript:alert(1)").ok).toBe(false);
    expect(validateLivePreviewUrl("file:///etc/hosts").ok).toBe(false);
    expect(validateLivePreviewUrl("not a url").ok).toBe(false);
    expect(validateLivePreviewUrl("http://").ok).toBe(false);
  });

  it("rejects embedded credentials", () => {
    expect(validateLivePreviewUrl("http://user:pass@localhost:5173").ok).toBe(
      false,
    );
    expect(validateLivePreviewUrl("https://user@example.com/").ok).toBe(false);
  });

  it("rejects URLs over the 2048-char cap", () => {
    const over = `http://localhost:5173/${"a".repeat(2048)}`;
    expect(over.length).toBeGreaterThan(2048);
    expect(validateLivePreviewUrl(over).ok).toBe(false);
    const atCapPath = "a".repeat(2048 - "http://h/".length);
    expect(validateLivePreviewUrl(`http://h/${atCapPath}`).ok).toBe(true);
  });
});

describe("validateTopicSlug", () => {
  it("accepts valid slugs", () => {
    for (const slug of ["a", "topic", "my/topic-1_x", "9lives", "a".repeat(64)]) {
      expect(validateTopicSlug(slug)).toEqual({ ok: true, value: slug });
    }
  });

  it("treats empty input as unset", () => {
    expect(validateTopicSlug("")).toEqual({ ok: true, value: "" });
  });

  it("rejects invalid slugs instead of normalising them", () => {
    for (const slug of ["Topic", "-lead", "_lead", "/lead", "has space", "a.b", "a".repeat(65)]) {
      expect(validateTopicSlug(slug).ok).toBe(false);
    }
  });
});

describe("live preview settings storage", () => {
  it("defaults to unset", () => {
    expect(loadLivePreviewSettings(fakeStorage())).toEqual({
      url: "",
      topic: "",
      head: "",
    });
  });

  it("round-trips under crew.livepreview.v1", () => {
    const storage = fakeStorage();
    const saved = saveLivePreviewSettings(
      { url: "http://localhost:5173", topic: "my/topic", head: "abc1234" },
      storage,
    );
    expect(saved).toEqual({
      ok: true,
      value: { url: "http://localhost:5173/", topic: "my/topic", head: "abc1234" },
    });
    expect(storage.getItem(LIVE_PREVIEW_SETTINGS_KEY)).toContain("my/topic");
    expect(loadLivePreviewSettings(storage)).toEqual({
      url: "http://localhost:5173/",
      topic: "my/topic",
      head: "abc1234",
    });
  });

  it("does not persist invalid settings", () => {
    const storage = fakeStorage();
    const saved = saveLivePreviewSettings(
      { url: "http://user:pass@localhost:5173", topic: "ok", head: "" },
      storage,
    );
    expect(saved.ok).toBe(false);
    expect(storage.getItem(LIVE_PREVIEW_SETTINGS_KEY)).toBeNull();
  });

  it("does not persist an invalid head label", () => {
    const storage = fakeStorage();
    const saved = saveLivePreviewSettings(
      { url: "", topic: "ok", head: "bad head!" },
      storage,
    );
    expect(saved.ok).toBe(false);
    expect(storage.getItem(LIVE_PREVIEW_SETTINGS_KEY)).toBeNull();
  });

  it("clearing both fields removes the stored settings", () => {
    const storage = fakeStorage();
    saveLivePreviewSettings(
      { url: "http://localhost:5173", topic: "t", head: "" },
      storage,
    );
    saveLivePreviewSettings({ url: "", topic: "", head: "" }, storage);
    expect(storage.getItem(LIVE_PREVIEW_SETTINGS_KEY)).toBeNull();
    expect(loadLivePreviewSettings(storage)).toEqual({
      url: "",
      topic: "",
      head: "",
    });
  });

  it("drops invalid stored fields on load", () => {
    const storage = fakeStorage({
      [LIVE_PREVIEW_SETTINGS_KEY]: JSON.stringify({
        url: "http://user:pass@localhost:5173",
        topic: "Bad Topic",
      }),
    });
    expect(loadLivePreviewSettings(storage)).toEqual({
      url: "",
      topic: "",
      head: "",
    });
    expect(
      loadLivePreviewSettings(
        fakeStorage({ [LIVE_PREVIEW_SETTINGS_KEY]: "{nope" }),
      ),
    ).toEqual({ url: "", topic: "", head: "" });
  });
});

describe("crew live presence envelope", () => {
  const entry: CrewLivePresence = {
    from: "Alice",
    topic: "my/topic",
    head: "abc1234",
    state: "current",
  };

  it("builds a valid entry", () => {
    expect(buildCrewLivePresence(entry)).toEqual(entry);
  });

  it("carries the sharing flag only when true", () => {
    expect(buildCrewLivePresence({ ...entry, sharing: true })).toEqual({
      ...entry,
      sharing: true,
    });
    expect(buildCrewLivePresence({ ...entry, sharing: false })).toEqual(
      entry,
    );
    expect(
      parseCrewLivePresence({ ...entry, sharing: true })?.sharing,
    ).toBe(true);
    expect(
      parseCrewLivePresence({ ...entry, sharing: "yes" })?.sharing,
    ).toBeUndefined();
  });

  it("round-trips through the sendData envelope", () => {
    const built = buildCrewLivePresence(entry);
    expect(parseCrewLivePresence({ crewLivePresence: built })).toEqual(entry);
    expect(
      parseCrewLivePresence({ dataReceived: { crewLivePresence: built } }),
    ).toEqual(entry);
    expect(
      parseCrewLivePresence({ sendData: { crewLivePresence: built } }),
    ).toEqual(entry);
    expect(parseCrewLivePresence(built)).toEqual(entry);
  });

  it("accepts every documented state", () => {
    for (const state of [
      "current",
      "paused-conflict",
      "paused-diagnostic",
      "gone",
      "undone",
      "unknown",
    ] as const) {
      expect(
        parseCrewLivePresence({ ...entry, state })?.state,
      ).toBe(state);
    }
  });

  it("degrades unrecognised or missing state to unknown", () => {
    expect(parseCrewLivePresence({ ...entry, state: "weird" })?.state).toBe(
      "unknown",
    );
    const { state: _dropped, ...noState } = entry;
    expect(parseCrewLivePresence(noState)?.state).toBe("unknown");
  });

  it("rejects missing/blank/over-long senders and non-slug topics", () => {
    expect(parseCrewLivePresence({ ...entry, from: "" })).toBeNull();
    expect(parseCrewLivePresence({ ...entry, from: "   " })).toBeNull();
    expect(
      parseCrewLivePresence({ ...entry, from: "a".repeat(65) }),
    ).toBeNull();
    expect(parseCrewLivePresence({ ...entry, topic: "Bad Topic" })).toBeNull();
    expect(
      parseCrewLivePresence({ ...entry, topic: "a".repeat(65) }),
    ).toBeNull();
    expect(buildCrewLivePresence({ ...entry, from: "" })).toBeNull();
  });

  it("rejects over-long heads but allows an empty head", () => {
    expect(
      parseCrewLivePresence({ ...entry, head: "a".repeat(129) }),
    ).toBeNull();
    expect(parseCrewLivePresence({ ...entry, head: "" })?.head).toBe("");
    const { head: _dropped, ...noHead } = entry;
    expect(parseCrewLivePresence(noHead)?.head).toBe("");
  });

  it("rejects non-object payloads", () => {
    expect(parseCrewLivePresence(null)).toBeNull();
    expect(parseCrewLivePresence("presence")).toBeNull();
    expect(parseCrewLivePresence(42)).toBeNull();
    expect(parseCrewLivePresence([{ from: "Alice" }])).toBeNull();
    expect(parseCrewLivePresence({ crewLivePresence: null })).toBeNull();
  });
});
