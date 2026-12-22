import { describe, expect, it } from "vitest";
import {
  DEFAULT_VERIFY_COMMAND,
  VERIFY_COMMAND_STORAGE_KEY,
  landingFailureMessage,
  loadVerifyCommandDraft,
  parseVerifyCommand,
  saveVerifyCommandDraft,
  verifyOutputTail,
} from "./landingCommand";
import { DEFAULT_VERIFY_TIMEOUT_MS } from "./gitLanding";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    dump: () => Object.fromEntries(data),
  };
}

describe("parseVerifyCommand", () => {
  it("splits plain whitespace into argv with the default timeout", () => {
    const parsed = parseVerifyCommand("  npm   test -- --run  ");
    expect(parsed).toEqual({
      ok: true,
      argv: ["npm", "test", "--", "--run"],
      timeoutMs: DEFAULT_VERIFY_TIMEOUT_MS,
    });
  });

  it("honors single and double quotes, including embedded spaces", () => {
    expect(parseVerifyCommand(`node -e "console.log('hi there')"`)).toEqual({
      ok: true,
      argv: ["node", "-e", "console.log('hi there')"],
      timeoutMs: DEFAULT_VERIFY_TIMEOUT_MS,
    });
    expect(parseVerifyCommand(`sh -c 'echo "a b"'`)).toEqual({
      ok: true,
      argv: ["sh", "-c", 'echo "a b"'],
      timeoutMs: DEFAULT_VERIFY_TIMEOUT_MS,
    });
  });

  it("keeps operators as literal argv (never shell syntax)", () => {
    const parsed = parseVerifyCommand("npm test && rm -rf /");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.argv).toEqual(["npm", "test", "&&", "rm", "-rf", "/"]);
      expect(parsed.argv[2]).toBe("&&");
    }
  });

  it("rejects empty/whitespace-only commands and unclosed quotes", () => {
    expect(parseVerifyCommand("")).toMatchObject({ ok: false });
    expect(parseVerifyCommand("   \t  ")).toMatchObject({ ok: false });
    expect(parseVerifyCommand(`npm "test`)).toMatchObject({ ok: false });
    expect(parseVerifyCommand(`npm 'test`)).toMatchObject({ ok: false });
  });

  it("rejects empty quoted arguments and multiline/control input", () => {
    expect(parseVerifyCommand(`npm ""`)).toMatchObject({ ok: false });
    expect(parseVerifyCommand(`npm '' test`)).toMatchObject({ ok: false });
    expect(parseVerifyCommand("npm test\nrm -rf /")).toMatchObject({
      ok: false,
    });
    expect(parseVerifyCommand("npm\0test")).toMatchObject({ ok: false });
    expect(parseVerifyCommand("npm test\r\n")).toMatchObject({ ok: false });
  });

  it("enforces input length, argument count and argument length caps", () => {
    expect(parseVerifyCommand("a".repeat(2049))).toMatchObject({ ok: false });
    expect(parseVerifyCommand(Array.from({ length: 17 }, (_, i) => `a${i}`).join(" "))).toMatchObject({
      ok: false,
    });
    expect(parseVerifyCommand(`npm ${"x".repeat(257)}`)).toMatchObject({
      ok: false,
    });
    expect(parseVerifyCommand(`npm ${"x".repeat(256)}`)).toMatchObject({
      ok: true,
    });
    expect(
      parseVerifyCommand(Array.from({ length: 16 }, (_, i) => `a${i}`).join(" ")),
    ).toMatchObject({ ok: true });
  });
});

describe("verify command draft persistence", () => {
  it("defaults to npm test when storage is empty or unavailable", () => {
    const store = memoryStorage();
    expect(loadVerifyCommandDraft(store)).toBe(DEFAULT_VERIFY_COMMAND);
    expect(loadVerifyCommandDraft(null)).toBe(DEFAULT_VERIFY_COMMAND);
    expect(
      loadVerifyCommandDraft(memoryStorage({ [VERIFY_COMMAND_STORAGE_KEY]: "   " })),
    ).toBe(DEFAULT_VERIFY_COMMAND);
  });

  it("saves and reloads the raw draft under the stable key", () => {
    const store = memoryStorage();
    saveVerifyCommandDraft("pnpm test -- --run", store);
    expect(store.dump()[VERIFY_COMMAND_STORAGE_KEY]).toBe(
      "pnpm test -- --run",
    );
    expect(loadVerifyCommandDraft(store)).toBe("pnpm test -- --run");
  });

  it("survives a throwing storage handle", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadVerifyCommandDraft(broken)).toBe(DEFAULT_VERIFY_COMMAND);
    expect(() => saveVerifyCommandDraft("npm test", broken)).not.toThrow();
  });
});

describe("landingFailureMessage", () => {
  it("maps known refusal codes through the shared message table", () => {
    expect(
      landingFailureMessage({ ok: false, code: "dirty", error: "raw" }),
    ).toContain("Uncommitted changes");
    expect(
      landingFailureMessage({ ok: false, code: "land-behind", error: "raw" }),
    ).toContain("trunk moved");
  });

  it("falls back to the sanitized error text, then an honest generic", () => {
    expect(
      landingFailureMessage({ ok: false, error: "Couldn't reach remote." }),
    ).toBe("Couldn't reach remote.");
    expect(
      landingFailureMessage({ ok: false, code: "some-future-code" }),
    ).toBe("That action was refused — nothing was overwritten.");
    expect(landingFailureMessage(null)).toBeTruthy();
  });
});

describe("verifyOutputTail", () => {
  it("strips ANSI/control chars, normalizes CRLF, and caps output", () => {
    const raw = `${String.fromCharCode(27)}[31mFAIL${String.fromCharCode(27)}[0m\r\nline2\x07`;
    expect(verifyOutputTail(raw)).toBe("FAIL\nline2");
    const long = "a".repeat(20) + "b".repeat(20);
    const tail = verifyOutputTail(long, 10);
    expect(tail).toBe(`…${"b".repeat(10)}`);
  });
});
