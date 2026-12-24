import { describe, expect, it } from "vitest";
import source from "./App.tsx?raw";

describe("App crew callbacks", () => {
  // AppShell's VDO bridge depends on onUpdateCrew: a new identity per crew
  // change rebuilds the bridge and empties its member list.
  it("passes AppShell the stable crew list update", () => {
    expect(source).toContain("onUpdateCrew={crewList.update}");
  });

  it("has no hook that depends on the rendered crew list", () => {
    expect(source).not.toMatch(/\[[^\]\n]*\bcrews\b[^\]\n]*\],?\s*\)/);
  });
});
