import { describe, expect, it } from "vitest";
import {
  decideLand,
  refusalCodeToMessage,
  validateLandingConfig,
  DEFAULT_VERIFY_TIMEOUT_MS,
  MAX_VERIFY_TIMEOUT_MS,
  MIN_VERIFY_TIMEOUT_MS,
  type DecideLandInput,
} from "./gitLanding";

const baseInput: DecideLandInput = {
  expect: "propose-land",
  trunkSha: "a".repeat(40),
  topicSha: "b".repeat(40),
  verify: { ran: true, ok: true, exitCode: 0, timedOut: false },
  conflicts: null,
  policy: { trunkProtected: false },
};

describe("decideLand", () => {
  it("lands a verified, conflict-free, allowed proposal", () => {
    expect(decideLand(baseInput)).toEqual({ outcome: "land" });
    expect(
      decideLand({
        ...baseInput,
        conflicts: [],
        policy: { trunkProtected: true, allowAuthorSelfLand: true },
      }),
    ).toEqual({ outcome: "land" });
  });

  it("already-landed when shas match or ancestry flag is set", () => {
    expect(
      decideLand({
        ...baseInput,
        topicSha: baseInput.trunkSha,
        verify: { ran: false, ok: false },
      }),
    ).toEqual({ outcome: "already-landed", reason: "already-landed" });
    expect(
      decideLand({ ...baseInput, alreadyLanded: true }),
    ).toEqual({ outcome: "already-landed", reason: "already-landed" });
    expect(
      decideLand({
        ...baseInput,
        trunkSha: "A".repeat(40),
        topicSha: "a".repeat(40),
      }),
    ).toMatchObject({ outcome: "already-landed" });
  });

  it("never lands unverified (missing/incomplete verify)", () => {
    expect(
      decideLand({ ...baseInput, verify: { ran: false, ok: true } }),
    ).toMatchObject({ outcome: "bounce", reason: "verify-not-configured" });
    expect(
      decideLand({
        ...baseInput,
        verify: undefined as unknown as DecideLandInput["verify"],
      }),
    ).toMatchObject({ outcome: "bounce", reason: "verify-not-configured" });
  });

  it("timeout is never a pass, even if ok is true", () => {
    expect(
      decideLand({
        ...baseInput,
        verify: { ran: true, ok: false, timedOut: true, exitCode: null },
      }),
    ).toMatchObject({ outcome: "bounce", reason: "verify-timeout" });
    expect(
      decideLand({
        ...baseInput,
        verify: { ran: true, ok: true, timedOut: true },
      }),
    ).toMatchObject({ outcome: "bounce", reason: "verify-timeout" });
  });

  it("bounces failed verify with exit code detail", () => {
    const verdict = decideLand({
      ...baseInput,
      verify: { ran: true, ok: false, exitCode: 2, timedOut: false },
    });
    expect(verdict.outcome).toBe("bounce");
    expect(verdict.reason).toBe("verify-failed");
    expect(verdict.detail).toContain("2");
  });

  it("stale verify bounces, and verify failure beats conflict", () => {
    expect(
      decideLand({ ...baseInput, staleVerify: true }),
    ).toMatchObject({ outcome: "bounce", reason: "stale-verify" });
    expect(
      decideLand({
        ...baseInput,
        verify: { ran: true, ok: false, exitCode: 1 },
        conflicts: ["a.txt"],
      }),
    ).toMatchObject({ outcome: "bounce", reason: "verify-failed" });
  });

  it("bounces conflicts with capped, sanitized file list", () => {
    const conflicts = Array.from(
      { length: 80 },
      (_, i) => `dir/file-${i}.ts`,
    );
    const verdict = decideLand({ ...baseInput, conflicts });
    expect(verdict.outcome).toBe("bounce");
    expect(verdict.reason).toBe("conflict");
    expect(verdict.files).toHaveLength(50);
    expect(verdict.files?.[0]).toBe("dir/file-0.ts");
    expect(verdict.detail).toContain("dir/file-0.ts");
    expect(verdict.detail).toContain("+45 more");

    const deduped = decideLand({
      ...baseInput,
      conflicts: [" b.txt\n", "b.txt", "a.txt", ""],
    });
    expect(deduped.files).toEqual(["b.txt", "a.txt"]);
  });

  it("escalates when conflict check was not run or unreadable", () => {
    expect(
      decideLand({
        ...baseInput,
        conflicts: undefined as unknown as null,
      }),
    ).toMatchObject({
      outcome: "escalate",
      reason: "conflict-check-unavailable",
    });
    expect(
      decideLand({
        ...baseInput,
        conflicts: "clean" as unknown as null,
      }),
    ).toMatchObject({
      outcome: "escalate",
      reason: "conflict-check-unavailable",
    });
  });

  it("bounces a protected trunk unless policy explicitly allows it", () => {
    expect(
      decideLand({
        ...baseInput,
        policy: { trunkProtected: true },
      }),
    ).toMatchObject({ outcome: "bounce", reason: "trunk-protected" });
    expect(
      decideLand({
        ...baseInput,
        policy: { trunkProtected: true, allowAuthorSelfLand: false },
      }),
    ).toMatchObject({ outcome: "bounce", reason: "trunk-protected" });
    expect(
      decideLand({
        ...baseInput,
        policy: { trunkProtected: true, allowAuthorSelfLand: true },
      }),
    ).toEqual({ outcome: "land" });
  });

  it("bounces moved heads, stale topics and bad requests", () => {
    expect(
      decideLand({ ...baseInput, headMismatch: true }),
    ).toMatchObject({ outcome: "bounce", reason: "head-mismatch" });
    expect(
      decideLand({ ...baseInput, landBehind: true }),
    ).toMatchObject({ outcome: "bounce", reason: "land-behind" });
    expect(
      decideLand({
        ...baseInput,
        expect: "other" as unknown as "propose-land",
      }),
    ).toMatchObject({ outcome: "bounce", reason: "invalid-expect" });
  });

  it("does not mutate its input", () => {
    const input: DecideLandInput = {
      ...baseInput,
      conflicts: ["a.txt"],
      policy: { trunkProtected: false },
    };
    const snapshot = JSON.stringify(input);
    decideLand(input);
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});

describe("validateLandingConfig", () => {
  it("defaults to unconfigured with default timeout", () => {
    expect(validateLandingConfig()).toEqual({
      ok: true,
      value: {
        verifyCommand: [],
        timeoutMs: DEFAULT_VERIFY_TIMEOUT_MS,
        configured: false,
      },
    });
    expect(validateLandingConfig({ verifyCommand: [] })).toEqual({
      ok: true,
      value: {
        verifyCommand: [],
        timeoutMs: DEFAULT_VERIFY_TIMEOUT_MS,
        configured: false,
      },
    });
  });

  it("accepts a valid argv array and copies it", () => {
    const argv = ["npm", "test", "--", "--runInBand"];
    const result = validateLandingConfig({
      verifyCommand: argv,
      timeoutMs: 42_000,
    });
    expect(result).toEqual({
      ok: true,
      value: {
        verifyCommand: argv,
        timeoutMs: 42_000,
        configured: true,
      },
    });
    if (result.ok) {
      expect(result.value.verifyCommand).not.toBe(argv);
    }
  });

  it("rejects shell strings, empty/oversized argv and bad args", () => {
    expect(
      validateLandingConfig({
        verifyCommand: "npm test" as unknown as string[],
      }).ok,
    ).toBe(false);
    expect(
      validateLandingConfig({ verifyCommand: ["sh", "-c", "echo hi"] }).ok,
    ).toBe(true);
    expect(
      validateLandingConfig({
        verifyCommand: ["   "],
      }).ok,
    ).toBe(false);
    expect(
      validateLandingConfig({
        verifyCommand: Array.from({ length: 17 }, () => "arg"),
      }).ok,
    ).toBe(false);
    expect(
      validateLandingConfig({ verifyCommand: ["a".repeat(257)] }).ok,
    ).toBe(false);
    expect(
      validateLandingConfig({ verifyCommand: ["npm", ""] }).ok,
    ).toBe(false);
    expect(
      validateLandingConfig({ verifyCommand: ["npm", "a\nb"] }).ok,
    ).toBe(false);
    expect(
      validateLandingConfig({ verifyCommand: ["npm", "a\0b"] }).ok,
    ).toBe(false);
    expect(
      validateLandingConfig({
        verifyCommand: null,
      }).ok,
    ).toBe(true);
  });

  it("clamps timeout to 5s..600s and rejects invalid timeouts", () => {
    const low = validateLandingConfig({ timeoutMs: 1_000 });
    expect(low.ok && low.value.timeoutMs).toBe(MIN_VERIFY_TIMEOUT_MS);
    const high = validateLandingConfig({ timeoutMs: 9_999_999 });
    expect(high.ok && high.value.timeoutMs).toBe(MAX_VERIFY_TIMEOUT_MS);
    expect(validateLandingConfig({ timeoutMs: 0 }).ok).toBe(false);
    expect(validateLandingConfig({ timeoutMs: -5 }).ok).toBe(false);
    expect(validateLandingConfig({ timeoutMs: Number.NaN }).ok).toBe(false);
    expect(
      validateLandingConfig({ timeoutMs: "1000" as unknown as number }).ok,
    ).toBe(false);
    expect(
      validateLandingConfig(42 as unknown as Record<string, unknown>).ok,
    ).toBe(false);
  });
});

describe("refusalCodeToMessage", () => {
  it("maps known codes to human copy", () => {
    expect(refusalCodeToMessage("dirty")).toMatch(/uncommitted/i);
    expect(refusalCodeToMessage("verify-timeout")).toMatch(/timeout/i);
    expect(refusalCodeToMessage("verify-failed")).toMatch(/verify failed/i);
    expect(refusalCodeToMessage("conflict")).toMatch(/conflicts/i);
    expect(refusalCodeToMessage("land-behind")).toMatch(/trunk moved/i);
    expect(refusalCodeToMessage("head-mismatch")).toMatch(/older version/i);
    expect(refusalCodeToMessage("push-rejected")).toMatch(/never force-pushes/i);
    expect(refusalCodeToMessage("trunk-protected")).toMatch(/protected/i);
    expect(refusalCodeToMessage("non-fast-forward")).toMatch(/force-pushes/i);
    expect(refusalCodeToMessage("not-ff")).toMatch(/force-pushes/i);
    expect(refusalCodeToMessage("already-landed")).toMatch(/already contains/i);
    expect(refusalCodeToMessage("verify-not-configured")).toMatch(/no verify/i);
    expect(refusalCodeToMessage("conflict-check-unavailable")).toMatch(
      /too old/i,
    );
  });

  it("is case-insensitive and falls back safely for unknown codes", () => {
    expect(refusalCodeToMessage("DIRTY")).toMatch(/uncommitted/i);
    expect(refusalCodeToMessage("wat")).toMatch(/refused/i);
    expect(refusalCodeToMessage(null)).toMatch(/refused/i);
    expect(refusalCodeToMessage(undefined)).toMatch(/refused/i);
  });
});

