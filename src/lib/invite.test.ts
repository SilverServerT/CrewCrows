import { describe, expect, it } from "vitest";
import {
  createLocalSession,
  createPasswordSession,
  extractInviteToken,
  inviteLinkForToken,
  isValidInviteToken,
  sha256Hex,
  tokenFromLocation,
  updateDisplayName,
  validateSession,
  type Session,
} from "./invite";

// Fictional 43-char base64url token (same shape as generated invites).
const TOKEN = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

describe("sha256Hex", () => {
  it("matches known vectors", async () => {
    expect(await sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("extractInviteToken", () => {
  it("returns a bare token unchanged", () => {
    expect(extractInviteToken(TOKEN)).toBe(TOKEN);
    expect(extractInviteToken(`  ${TOKEN}\n`)).toBe(TOKEN);
  });

  it("extracts from a hash-route invite URL", () => {
    expect(
      extractInviteToken(`http://localhost:5173/#/i/${TOKEN}`),
    ).toBe(TOKEN);
    expect(extractInviteToken(`https://crew.example.com/#/i/${TOKEN}`)).toBe(
      TOKEN,
    );
  });

  it("extracts from a query invite URL", () => {
    expect(extractInviteToken(`http://localhost:5173/?i=${TOKEN}`)).toBe(
      TOKEN,
    );
  });

  it("extracts a link pasted inside prose", () => {
    expect(
      extractInviteToken(`here is your invite: http://localhost:5173/#/i/${TOKEN} enjoy`),
    ).toBe(TOKEN);
  });

  it("returns empty for blank input", () => {
    expect(extractInviteToken("   ")).toBe("");
  });
});

describe("tokenFromLocation", () => {
  const loc = (hash: string, search = "") =>
    ({ hash, search }) as unknown as Location;

  it("reads the hash route", () => {
    expect(tokenFromLocation(loc(`#/i/${TOKEN}`))).toBe(TOKEN);
    expect(tokenFromLocation(loc(`#i/${TOKEN}`))).toBe(TOKEN);
  });

  it("reads the query param", () => {
    expect(tokenFromLocation(loc("", `?i=${TOKEN}`))).toBe(TOKEN);
  });

  it("returns null when absent", () => {
    expect(tokenFromLocation(loc(""))).toBeNull();
  });
});

describe("inviteLinkForToken", () => {
  it("builds a hash-route invite URL carrying the token", () => {
    const link = inviteLinkForToken(TOKEN);
    expect(link.endsWith(`/#/i/${TOKEN}`)).toBe(true);
    const withCode = inviteLinkForToken(TOKEN, "a".repeat(64));
    expect(withCode.endsWith(`/#/i/${TOKEN}?code=${"a".repeat(64)}`)).toBe(true);
    // Round-trips back to the token.
    expect(extractInviteToken(link)).toBe(TOKEN);
  });
});

describe("createPasswordSession", () => {
  it("rejects wrong or unconfigured passwords", async () => {
    // Deterministic in tests: either password joining is unconfigured in
    // this env, the password is wrong, or storage is unavailable.
    const result = await createPasswordSession(
      "definitely-wrong-password-xyz",
      "Bob",
    );
    expect(result.ok).toBe(false);
  });
});

describe("updateDisplayName", () => {
  it("returns null when there is no stored session", () => {
    // Node test env has no localStorage-backed session.
    expect(updateDisplayName("Bob")).toBeNull();
  });
});

describe("isValidInviteToken", () => {
  it("rejects short tokens without hashing", async () => {
    expect(await isValidInviteToken("short")).toBe(false);
  });
});

describe("local crew profiles", () => {
  it("accepts local sessions without any baked-in credential", async () => {
    const session: Session = {
      local: true,
      displayName: "Sam",
      expiresAt: Date.now() + 1000,
    };
    expect(await validateSession(session)).toEqual(session);
  });

  it("createLocalSession validates the display name", () => {
    expect(createLocalSession("   ").ok).toBe(false);
  });
});
