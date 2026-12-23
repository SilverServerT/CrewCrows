import { describe, expect, it } from "vitest";
import {
  isSafeLinkHref,
  LINK_DISPLAY_MAX_LENGTH,
  shortenLinkText,
  tokenizeMessageLinks,
} from "./links";

describe("tokenizeMessageLinks", () => {
  it("returns plain text untouched when there are no links", () => {
    expect(tokenizeMessageLinks("hello there")).toEqual([
      { type: "text", text: "hello there" },
    ]);
    expect(tokenizeMessageLinks("")).toEqual([]);
  });

  it("linkifies an https URL mid-sentence", () => {
    expect(tokenizeMessageLinks("see https://vdo.ninja/?room=abc now")).toEqual([
      { type: "text", text: "see " },
      {
        type: "link",
        text: "https://vdo.ninja/?room=abc",
        href: "https://vdo.ninja/?room=abc",
      },
      { type: "text", text: " now" },
    ]);
  });

  it("keeps trailing sentence punctuation outside the link", () => {
    const chunks = tokenizeMessageLinks("wow, check https://example.com/a.b! amazing");
    expect(chunks).toEqual([
      { type: "text", text: "wow, check " },
      { type: "link", text: "https://example.com/a.b", href: "https://example.com/a.b" },
      { type: "text", text: "! amazing" },
    ]);
  });

  it("keeps balanced parentheses inside the link", () => {
    const chunks = tokenizeMessageLinks("(see https://example.com/Foo_(bar))");
    expect(chunks).toEqual([
      { type: "text", text: "(see " },
      {
        type: "link",
        text: "https://example.com/Foo_(bar)",
        href: "https://example.com/Foo_(bar)",
      },
      { type: "text", text: ")" },
    ]);
  });

  it("upgrades www. links to https hrefs", () => {
    expect(tokenizeMessageLinks("go to www.example.com/docs please")).toEqual([
      { type: "text", text: "go to " },
      {
        type: "link",
        text: "www.example.com/docs",
        href: "https://www.example.com/docs",
      },
      { type: "text", text: " please" },
    ]);
  });

  it("linkifies email addresses as mailto", () => {
    expect(tokenizeMessageLinks("mail sam@example.co.uk anytime")).toEqual([
      { type: "text", text: "mail " },
      {
        type: "link",
        text: "sam@example.co.uk",
        href: "mailto:sam@example.co.uk",
      },
      { type: "text", text: " anytime" },
    ]);
  });

  it("handles multiple links", () => {
    const links = tokenizeMessageLinks("https://a.example and www.b.example/x.").filter(
      (c) => c.type === "link",
    );
    expect(links).toHaveLength(2);
  });
});

describe("shortenLinkText", () => {
  it("leaves short links and ordinary text untouched", () => {
    const short = "https://vdo.ninja/?room=abc";
    expect(shortenLinkText(short)).toBe(short);
    expect(shortenLinkText("www.example.com/docs")).toBe("www.example.com/docs");
  });

  it("leaves a link exactly at the threshold unchanged", () => {
    const atLimit = "https://example.com/" + "a".repeat(LINK_DISPLAY_MAX_LENGTH - 20);
    expect(atLimit).toHaveLength(LINK_DISPLAY_MAX_LENGTH);
    expect(shortenLinkText(atLimit)).toBe(atLimit);
  });

  it("shortens long URLs with a middle ellipsis and keeps start/end", () => {
    const long = "https://example.com/" + "a".repeat(400);
    const shown = shortenLinkText(long);
    expect(shown.length).toBe(LINK_DISPLAY_MAX_LENGTH);
    expect(shown).toContain("…");
    expect(shown.startsWith("https://example.com/")).toBe(true);
    expect(shown.endsWith("a")).toBe(true);
    expect(shown).not.toBe(long);
  });

  it("respects a custom maximum length", () => {
    const shown = shortenLinkText("https://example.com/abcdefghijklmnop", 20);
    expect(shown.length).toBeLessThanOrEqual(20);
    expect(shown).toContain("…");
    expect(shown.startsWith("https://")).toBe(true);
    expect(shown.endsWith("op")).toBe(true);
  });

  it("never turns a non-http(s)/mailto target into a safe link", () => {
    expect(isSafeLinkHref("https://example.com/x")).toBe(true);
    expect(isSafeLinkHref("http://example.com/x")).toBe(true);
    expect(isSafeLinkHref("mailto:sam@example.com")).toBe(true);
    expect(isSafeLinkHref("javascript:alert(1)")).toBe(false);
    expect(isSafeLinkHref("data:text/html,hi")).toBe(false);
    expect(isSafeLinkHref("file:///etc/passwd")).toBe(false);
  });
});
