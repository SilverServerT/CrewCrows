import { describe, expect, it } from "vitest";
import { crewNameLines } from "./crewNameLines";

describe("crewNameLines", () => {
  it("keeps a short name on one line", () => {
    expect(crewNameLines("Crew Crows")).toEqual({ first: "Crew Crows", rest: "" });
  });

  it("moves words that don't fit beside the version to the next line", () => {
    expect(crewNameLines("Crew Hangout")).toEqual({ first: "Crew", rest: "Hangout" });
    expect(crewNameLines("The Extraordinary Crows")).toEqual({
      first: "The",
      rest: "Extraordinary Crows",
    });
  });

  it("keeps a long first word whole and tidies spaces", () => {
    expect(crewNameLines("  Extraordinary   Crows ")).toEqual({
      first: "Extraordinary",
      rest: "Crows",
    });
    expect(crewNameLines("")).toEqual({ first: "", rest: "" });
  });
});
