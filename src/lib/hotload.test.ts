import { describe, expect, it } from "vitest";
import {
  buildCrewHotBuild,
  buildCrewHotViewing,
  buildIdMatches,
  deriveHotBuildState,
  foreignHotTabId,
  hotBuildKey,
  isValidBuildId,
  isValidHotBuildCard,
  loadHotFollowPrefs,
  ownHotTabId,
  parseCrewHotBuild,
  parseCrewHotViewing,
  saveHotFollowPrefs,
  shortBuildId,
  type HotFollowPrefs,
} from "./hotload";

const ID_A = "0123456789abcdef";
const ID_B = "fedcba9876543210";

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}

describe("buildId validation/matching", () => {
  it("accepts only 16 lowercase hex chars", () => {
    expect(isValidBuildId(ID_A)).toBe(true);
    expect(isValidBuildId("0123456789ABCDEF")).toBe(false);
    expect(isValidBuildId("abc")).toBe(false);
    expect(isValidBuildId(`${ID_A}0`)).toBe(false);
    expect(isValidBuildId(null)).toBe(false);
    expect(isValidBuildId(16)).toBe(false);
  });

  it("matches only when both sides are valid buildIds", () => {
    expect(buildIdMatches(ID_A, ID_A)).toBe(true);
    expect(buildIdMatches(ID_A, ID_B)).toBe(false);
    expect(buildIdMatches("nope", "nope")).toBe(false);
    expect(buildIdMatches(ID_A, null)).toBe(false);
  });

  it("shortens for display", () => {
    expect(shortBuildId(ID_A)).toBe("01234567…");
  });
});

describe("crewHotBuild envelope", () => {
  it("builds a valid publish envelope", () => {
    const env = buildCrewHotBuild({
      from: "Ada",
      topic: "demo/game",
      buildId: ID_A,
      title: "Demo",
      action: "publish",
      ts: 42,
    });
    expect(env).toEqual({
      from: "Ada",
      topic: "demo/game",
      buildId: ID_A,
      title: "Demo",
      action: "publish",
      ts: 42,
    });
  });

  it("rejects bad core fields, truncates title", () => {
    expect(buildCrewHotBuild({ from: "", topic: "demo", buildId: ID_A, action: "publish" })).toBeNull();
    expect(buildCrewHotBuild({ from: "x".repeat(65), topic: "demo", buildId: ID_A, action: "publish" })).toBeNull();
    expect(buildCrewHotBuild({ from: "Ada", topic: "Bad Topic!", buildId: ID_A, action: "publish" })).toBeNull();
    expect(buildCrewHotBuild({ from: "Ada", topic: "demo", buildId: "zz", action: "publish" })).toBeNull();
    const env = buildCrewHotBuild({
      from: "Ada",
      topic: "demo",
      buildId: ID_A,
      title: "t".repeat(200),
      action: "publish",
    });
    expect(env?.title).toHaveLength(60);
  });

  it("parses inner and wrapped forms, drops invalid shapes", () => {
    const env = buildCrewHotBuild({ from: "Ada", topic: "demo", buildId: ID_A, action: "publish", ts: 7 });
    expect(parseCrewHotBuild(env)).toEqual(env);
    expect(parseCrewHotBuild({ dataReceived: { crewHotBuild: env } })).toEqual(env);
    expect(parseCrewHotBuild({ sendData: { crewHotBuild: env } })).toEqual(env);
    expect(parseCrewHotBuild({ crewHotBuild: env })).toEqual(env);
    expect(parseCrewHotBuild(null)).toBeNull();
    expect(parseCrewHotBuild("nope")).toBeNull();
    expect(parseCrewHotBuild({ ...env, buildId: "bad" })).toBeNull();
    expect(parseCrewHotBuild({ ...env, action: "dance" })).toBeNull();
    expect(parseCrewHotBuild({ ...env, topic: "../escape" })).toBeNull();
    expect(parseCrewHotBuild({ ...env, from: " " })).toBeNull();
  });
});

describe("crewHotViewing envelope", () => {
  it("round-trips and rejects bad shapes", () => {
    const v = buildCrewHotViewing({ from: "Bo", builder: "Ada", topic: "demo" });
    expect(parseCrewHotViewing(v)).toEqual(v);
    expect(parseCrewHotViewing({ dataReceived: { crewHotViewing: v } })).toEqual(v);
    expect(buildCrewHotViewing({ from: "", builder: "Ada", topic: "demo" })).toBeNull();
    expect(parseCrewHotViewing({ from: "Bo", builder: "Ada", topic: "Bad!" })).toBeNull();
  });
});

describe("hot build card validation (chatHistory persistence)", () => {
  it("accepts well-formed cards only", () => {
    expect(isValidHotBuildCard({ from: "Ada", topic: "demo", buildId: ID_A, title: "T" })).toBe(true);
    expect(isValidHotBuildCard({ from: "Ada", topic: "demo", buildId: "bad", title: "T" })).toBe(false);
    expect(isValidHotBuildCard({ from: "Ada", topic: "demo", buildId: ID_A, title: "t".repeat(61) })).toBe(false);
    expect(isValidHotBuildCard({ from: "", topic: "demo", buildId: ID_A, title: "" })).toBe(false);
    expect(isValidHotBuildCard(null)).toBe(false);
  });
});

describe("deriveHotBuildState", () => {
  it("never calls a mismatch current", () => {
    expect(deriveHotBuildState({ announcedBuildId: ID_A, localBuildId: ID_A, hasLocal: true })).toBe("current");
    expect(deriveHotBuildState({ announcedBuildId: ID_A, localBuildId: ID_B, hasLocal: true })).toBe("paused-mismatch");
    expect(deriveHotBuildState({ announcedBuildId: ID_A, localBuildId: null, hasLocal: false })).toBe("paused-diagnostic");
    expect(deriveHotBuildState({ announcedBuildId: ID_A, localBuildId: ID_A, hasLocal: true, gone: true })).toBe("gone");
    expect(deriveHotBuildState({ announcedBuildId: "bad", localBuildId: ID_A, hasLocal: true })).toBe("paused-mismatch");
  });
});

describe("tab/prefs helpers", () => {
  it("keys are stable", () => {
    expect(hotBuildKey("Ada", "demo")).toBe("Ada:demo");
    expect(ownHotTabId("demo")).toBe("own:demo");
    expect(foreignHotTabId("Ada", "demo")).toBe("hot:Ada:demo");
  });

  it("follow prefs round-trip and drop tampered values", () => {
    const storage = fakeStorage();
    const prefs: HotFollowPrefs = { follow: { "Ada:demo": true, "Bo:demo": false } };
    saveHotFollowPrefs(prefs, storage);
    expect(loadHotFollowPrefs(storage)).toEqual(prefs);

    const tampered = fakeStorage({
      "crew.hotbuild.v1": JSON.stringify({
        follow: { "Ada:demo": true, "Bo:demo": "yes", ["x".repeat(200)]: true },
      }),
    });
    expect(loadHotFollowPrefs(tampered)).toEqual({ follow: { "Ada:demo": true } });

    expect(loadHotFollowPrefs(fakeStorage({ "crew.hotbuild.v1": "{nope" }))).toEqual({ follow: {} });
    expect(loadHotFollowPrefs(null)).toEqual({ follow: {} });
  });
});
