import { describe, expect, it } from "vitest";
import {
  findMentionToken,
  rankMentionCandidates,
  replaceMention,
} from "./mentions";

describe("findMentionToken", () => {
  it("finds a token at the start of the draft", () => {
    expect(findMentionToken("@Sil", 4)).toEqual({ start: 0, query: "Sil" });
  });

  it("finds a token after whitespace, ending at the cursor", () => {
    expect(findMentionToken("hey @Sil there", 8)).toEqual({
      start: 4,
      query: "Sil",
    });
  });

  it("returns null when the cursor is past the token", () => {
    expect(findMentionToken("hey @Silver ", 12)).toBeNull();
    expect(findMentionToken("hello", 5)).toBeNull();
  });

  it("does not trigger inside an email-like word", () => {
    expect(findMentionToken("user@host", 9)).toBeNull();
  });

  it("matches an empty query right after @", () => {
    expect(findMentionToken("hi @", 4)).toEqual({ start: 3, query: "" });
  });
});

describe("rankMentionCandidates", () => {
  it("prefix matches come before substring matches", () => {
    expect(
      rankMentionCandidates(["xSilver", "SilverServerT", "silverfrost"], "silv"),
    ).toEqual(["silverfrost", "SilverServerT", "xSilver"]);
  });

  it("empty query returns alphabetical candidates up to the limit", () => {
    expect(rankMentionCandidates(["Rens", "Anna", "Mike"], "")).toEqual([
      "Anna",
      "Mike",
      "Rens",
    ]);
    expect(rankMentionCandidates(["a", "b", "c"], "", 2)).toEqual(["a", "b"]);
  });

  it("no matches returns an empty list", () => {
    expect(rankMentionCandidates(["Anna"], "zzz")).toEqual([]);
  });
});

describe("replaceMention", () => {
  it("replaces the token with @Name plus a trailing space", () => {
    const text = "hey @Sil you";
    const token = findMentionToken(text, 8);
    expect(token).not.toBeNull();
    if (!token) return;
    expect(replaceMention(text, token, 8, "SilverServerT")).toBe(
      "hey @SilverServerT  you",
    );
  });
});
