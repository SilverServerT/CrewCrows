import { describe, expect, it } from "vitest";
import {
  parseCommandLine,
  parseRoomProject,
  roomProjectEqual,
  roomProjectFingerprint,
  validateRoomProjectDraft,
} from "./roomProject";

describe("parseRoomProject", () => {
  it("accepts valid fields and strips updatedAt metadata", () => {
    expect(
      parseRoomProject({
        repoUrl: "https://github.com/example/demo.git/",
        defaultBranch: "release/v1.2",
        buildCommand: "npm run build",
        outputDir: "./dist/",
        verifyCommand: "npm test",
        updatedAt: 1234.9,
      }),
    ).toEqual({
      repoUrl: "https://github.com/example/demo.git",
      defaultBranch: "release/v1.2",
      buildCommand: "npm run build",
      outputDir: "dist",
      verifyCommand: "npm test",
      updatedAt: 1234,
    });
  });

  it("accepts scp-like git URLs", () => {
    expect(
      parseRoomProject({ repoUrl: "git@github.com:example/demo.git" }),
    ).toEqual({ repoUrl: "git@github.com:example/demo.git" });
  });

  it("drops invalid repo URLs", () => {
    for (const repoUrl of [
      "ftp://github.com/x/y",
      "https://user:pass@github.com/x/y.git",
      "https://github.com/example/demo repo",
      "not a url",
      `https://github.com/${"a".repeat(600)}`,
    ]) {
      expect(parseRoomProject({ repoUrl, defaultBranch: "main" })).toEqual({
        defaultBranch: "main",
      });
    }
  });

  it("drops invalid branches", () => {
    for (const defaultBranch of [
      "-bad",
      "has space",
      "a..b",
      "trailing/",
      "trailing.",
      "x".repeat(129),
    ]) {
      expect(parseRoomProject({ defaultBranch })).toBeUndefined();
    }
  });

  it("drops invalid commands and output dirs", () => {
    expect(
      parseRoomProject({
        buildCommand: "npm run\nbuild",
        verifyCommand: "npm test\u0007",
        outputDir: "../etc",
      }),
    ).toBeUndefined();
    expect(parseRoomProject({ outputDir: "/abs/path" })).toBeUndefined();
    expect(parseRoomProject({ outputDir: "a\\b" })).toBeUndefined();
    expect(parseRoomProject({ outputDir: "." })).toBeUndefined();
  });

  it("returns undefined for non-objects or empty projects", () => {
    expect(parseRoomProject(null)).toBeUndefined();
    expect(parseRoomProject([])).toBeUndefined();
    expect(parseRoomProject({ updatedAt: 5 })).toBeUndefined();
  });
});

describe("validateRoomProjectDraft", () => {
  it("treats empty strings as unset and stamps updatedAt", () => {
    const result = validateRoomProjectDraft(
      {
        repoUrl: " https://github.com/example/demo ",
        defaultBranch: "",
        buildCommand: " npm run build ",
        outputDir: "./dist/",
        verifyCommand: " ",
      },
      4242,
    );
    expect(result).toEqual({
      ok: true,
      value: {
        repoUrl: "https://github.com/example/demo",
        buildCommand: "npm run build",
        outputDir: "dist",
        updatedAt: 4242,
      },
    });
  });

  it("rejects invalid fields with messages", () => {
    const badUrl = validateRoomProjectDraft({
      repoUrl: "https://user:pass@github.com/example/demo",
    });
    expect(badUrl.ok).toBe(false);
    if (!badUrl.ok) expect(badUrl.error).toMatch(/Repo URL/i);

    const badBranch = validateRoomProjectDraft({ defaultBranch: "a..b" });
    expect(badBranch.ok).toBe(false);
    if (!badBranch.ok) expect(badBranch.error).toMatch(/branch/i);

    const badBuild = validateRoomProjectDraft({
      buildCommand: "npm run\nbuild",
    });
    expect(badBuild.ok).toBe(false);
    if (!badBuild.ok) expect(badBuild.error).toMatch(/Build command/i);

    const badOutput = validateRoomProjectDraft({ outputDir: "../../x" });
    expect(badOutput.ok).toBe(false);
    if (!badOutput.ok) expect(badOutput.error).toMatch(/Output directory/i);

    const badVerify = validateRoomProjectDraft({
      verifyCommand: `npm ${"x".repeat(600)}`,
    });
    expect(badVerify.ok).toBe(false);
    if (!badVerify.ok) expect(badVerify.error).toMatch(/Verify command/i);
  });
});

describe("roomProjectEqual and fingerprint", () => {
  it("compares fields excluding updatedAt", () => {
    const a = {
      repoUrl: "https://github.com/example/demo.git",
      defaultBranch: "main",
      updatedAt: 1,
    };
    const b = { ...a, updatedAt: 99 };
    expect(roomProjectEqual(a, b)).toBe(true);
    expect(roomProjectEqual(a, { ...b, defaultBranch: "dev" })).toBe(false);
    expect(roomProjectEqual(undefined, undefined)).toBe(true);
    expect(roomProjectEqual(undefined, b)).toBe(false);
    expect(roomProjectFingerprint(a)).toBe(roomProjectFingerprint(b));
    expect(roomProjectFingerprint(a)).not.toBe(
      roomProjectFingerprint({ ...a, defaultBranch: "dev" }),
    );
  });
});

describe("parseCommandLine", () => {
  it("splits whitespace and quotes without a shell", () => {
    expect(parseCommandLine(`npm run "build all" 'x y'`)).toEqual({
      ok: true,
      argv: ["npm", "run", "build all", "x y"],
    });
  });

  it("rejects malformed or over-limit commands", () => {
    expect(parseCommandLine("").ok).toBe(false);
    expect(parseCommandLine("   ").ok).toBe(false);
    expect(parseCommandLine(`npm "unclosed`).ok).toBe(false);
    expect(parseCommandLine("npm  ''").ok).toBe(false);
    expect(parseCommandLine("npm\nrun").ok).toBe(false);
    expect(parseCommandLine("a ".repeat(17)).ok).toBe(false);
    expect(parseCommandLine(`npm ${"x".repeat(257)}`).ok).toBe(false);
    expect(parseCommandLine(`npm ${"x".repeat(2050)}`).ok).toBe(false);
    expect(parseCommandLine("npm\0test").ok).toBe(false);
  });
});
