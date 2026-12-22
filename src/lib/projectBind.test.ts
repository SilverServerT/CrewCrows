import { describe, expect, it } from "vitest";
import {
  presenceHeadFor,
  projectStatusSummary,
  suggestBranchForTopic,
} from "./projectBind";
import type { ProjectStatus } from "./desktop";

const base: ProjectStatus = {
  name: "my-repo",
  branch: "main",
  head: "abc1234def56",
  dirty: false,
  trackedDirty: false,
  untracked: 0,
  ahead: null,
  behind: null,
};

describe("projectStatusSummary", () => {
  it("renders clean bound repo", () => {
    expect(projectStatusSummary(base)).toBe(
      "my-repo · main · abc1234def56 · clean",
    );
  });

  it("renders detached, dirty, untracked, ahead/behind", () => {
    expect(
      projectStatusSummary({
        ...base,
        branch: null,
        dirty: true,
        untracked: 3,
        ahead: 1,
        behind: 2,
      }),
    ).toBe("my-repo · detached · abc1234def56 · dirty · 3 untracked · ↑1 · ↓2 behind");
  });

  it("omits zero ahead/behind", () => {
    expect(projectStatusSummary({ ...base, ahead: 0, behind: 0 })).toBe(
      "my-repo · main · abc1234def56 · clean",
    );
  });
});

describe("suggestBranchForTopic", () => {
  const branches = [
    { name: "main", head: "aaa111111111", current: true },
    { name: "agent/maya/ui", head: "bbb222222222", current: false },
    { name: "ui", head: "ccc333333333", current: false },
    { name: "feat/ui-rework", head: "ddd444444444", current: false },
  ];

  it("exact match wins", () => {
    expect(suggestBranchForTopic("ui", branches)).toBe("ui");
    expect(suggestBranchForTopic("main", branches)).toBe("main");
  });

  it("falls back to /topic suffix, then segment match", () => {
    const withoutExact = branches.filter((b) => b.name !== "ui");
    expect(suggestBranchForTopic("ui", withoutExact)).toBe("agent/maya/ui");
    expect(
      suggestBranchForTopic("ui", [
        { name: "feat/ui-rework", head: "x", current: false },
      ]),
    ).toBeNull();
    expect(suggestBranchForTopic("", branches)).toBeNull();
    expect(suggestBranchForTopic("nope", branches)).toBeNull();
  });
});

describe("presenceHeadFor", () => {
  it("bound repo head wins over manual label", () => {
    expect(presenceHeadFor(base, "manual1")).toBe("abc1234def56");
  });

  it("falls back to manual label when unbound", () => {
    expect(presenceHeadFor(null, "manual1")).toBe("manual1");
    expect(presenceHeadFor(null, "")).toBe("");
  });
});
