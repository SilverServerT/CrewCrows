import { describe, expect, it } from "vitest";
import {
  KEPT_PROJECTS_KEY,
  refusedChanges,
  setRefusedChanges,
  sourceKey,
} from "./projectChange";

const memory = (start?: string) => {
  let value = start ?? null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
};

describe("refused project changes", () => {
  it("are kept per room and crew", () => {
    const storage = memory();
    const key = sourceKey({ repoUrl: "https://example.com/a" });
    setRefusedChanges("c1", "site", [key], storage);
    expect(refusedChanges("c1", "site", storage)).toEqual([key]);
    expect(refusedChanges("c1", "other", storage)).toEqual([]);
    expect(refusedChanges("c2", "site", storage)).toEqual([]);
    setRefusedChanges("c1", "site", [], storage);
    expect(refusedChanges("c1", "site", storage)).toEqual([]);
  });

  it("survive damaged storage and stay limited", () => {
    expect(refusedChanges("c1", "site", memory("{broken"))).toEqual([]);
    expect(refusedChanges("c1", "site", memory('{"c1:site":[1,"x"]}'))).toEqual(["x"]);
    const storage = memory();
    setRefusedChanges("c1", "site", Array.from({ length: 99 }, String), storage);
    expect(refusedChanges("c1", "site", storage)).toHaveLength(20);
    expect(KEPT_PROJECTS_KEY).toBe("crew.keptProjects.v1");
  });
});
