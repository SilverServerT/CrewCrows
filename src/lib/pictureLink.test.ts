import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PICTURE_LOAD_FAILED,
  loadPicture,
  pictureHost,
  splitPictureLinks,
  tokenizeMessage,
} from "./pictureLink";

const encode = vi.hoisted(() => vi.fn(async () => "data:image/jpeg;base64,AAAA"));
vi.mock("./image", () => ({ fileToChatImage: encode }));

const picture = (alt: string, href: string) => ({ type: "picture", alt, href });
const text = (value: string) => ({ type: "text", text: value });

describe("splitPictureLinks", () => {
  it("finds a picture link and keeps the text around it", () => {
    expect(
      splitPictureLinks("Here: ![A crow](https://example.com/crow.png) done"),
    ).toEqual([
      text("Here: "),
      picture("A crow", "https://example.com/crow.png"),
      text(" done"),
    ]);
  });

  it("keeps balanced brackets and parentheses in the URL", () => {
    const href = "https://en.wikipedia.org/wiki/Crow_(bird)_[1].jpg?a=(b(c))";
    expect(splitPictureLinks(`(![x](${href}))`)).toEqual([
      text("("),
      picture("x", href),
      text(")"),
    ]);
  });

  it("finds several per message, an empty alt and a title", () => {
    expect(
      splitPictureLinks(
        '![](https://a.test/1.png)![two](https://b.test/2.gif "A title")\n![3](HTTPS://c.test/3)',
      ),
    ).toEqual([
      picture("", "https://a.test/1.png"),
      picture("two", "https://b.test/2.gif"),
      text("\n"),
      picture("3", "HTTPS://c.test/3"),
    ]);
  });

  it.each([
    "![a](https://a.test/1.png",
    "![a](https://a.test/(1.png",
    "![a](https://a.test/1 .png)",
    "![a(https://a.test/1.png)",
    "![a] (https://a.test/1.png)",
    "[a](https://a.test/1.png)",
    "![a](http://a.test/1.png)",
    "![a](javascript:alert(1))",
    "![a](data:image/png;base64,AAAA)",
    "![a](//a.test/1.png)",
    "![a](https://)",
    `![a](https://a.test/${"x".repeat(2100)})`,
  ])("leaves %s as text", (value) => {
    expect(splitPictureLinks(value)).toEqual([text(value)]);
  });

  it("still finds a picture after an unclosed one", () => {
    expect(
      splitPictureLinks("![a](https://x.test/( ![b](https://y.test/2.png)"),
    ).toEqual([
      text("![a](https://x.test/( "),
      picture("b", "https://y.test/2.png"),
    ]);
  });

  it("stays quick on a long run of openers", () => {
    const started = Date.now();
    splitPictureLinks("![a](https://x.test/(".repeat(800));
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("tokenizeMessage", () => {
  it("leaves plain links as they are next to pictures", () => {
    expect(
      tokenizeMessage("see https://a.test/x.png ![b](https://b.test/y.png)"),
    ).toEqual([
      text("see "),
      { type: "link", text: "https://a.test/x.png", href: "https://a.test/x.png" },
      text(" "),
      picture("b", "https://b.test/y.png"),
    ]);
  });
});

describe("pictureHost", () => {
  it("shows the real host, without user info, look-alike letters as punycode", () => {
    expect(pictureHost("https://example.com@evil.test/x.png")).toBe("evil.test");
    expect(pictureHost("https://exаmple.com/x.png")).toMatch(/^xn--/);
  });
});

describe("loadPicture", () => {
  const url = "https://a.test/1.png";
  const bytes = new Uint8Array([1, 2, 3]);
  const stubDesktop = (desktop: unknown) =>
    vi.stubGlobal("window", { crewDesktop: desktop });
  afterEach(() => {
    vi.unstubAllGlobals();
    encode.mockClear();
  });

  it("re-encodes the bytes from main into a plain bitmap", async () => {
    const loadPictureLink = vi.fn(async () => ({ ok: true, mime: "image/png", bytes }));
    stubDesktop({ loadPictureLink });
    expect(await loadPicture(url)).toEqual({
      ok: true,
      src: "data:image/jpeg;base64,AAAA",
    });
    expect(loadPictureLink).toHaveBeenCalledWith(url);
    expect(encode).toHaveBeenCalledTimes(1);
  });

  it("passes main's short failure text on", async () => {
    stubDesktop({
      loadPictureLink: async () => ({ ok: false, error: "This link isn't a picture." }),
    });
    expect(await loadPicture(url)).toEqual({
      ok: false,
      error: "This link isn't a picture.",
    });
  });

  it("answers a plain failure when anything throws or there is no app", async () => {
    const failed = { ok: false, error: PICTURE_LOAD_FAILED };
    stubDesktop(undefined);
    expect(await loadPicture(url)).toEqual(failed);
    stubDesktop({
      loadPictureLink: async () => {
        throw new Error("Unauthorized IPC sender");
      },
    });
    expect(await loadPicture(url)).toEqual(failed);
    encode.mockRejectedValueOnce(new Error("decode"));
    stubDesktop({ loadPictureLink: async () => ({ ok: true, mime: "image/png", bytes }) });
    expect(await loadPicture(url)).toEqual(failed);
  });

  it("uses the QA stub only with the test hook", async () => {
    const real = vi.fn(async () => ({ ok: false, error: "real" }));
    const stub = vi.fn(async () => ({ ok: false, error: "stub" }));
    vi.stubGlobal("window", {
      crewDesktop: { loadPictureLink: real },
      __crewTestPictureLoad: stub,
    });
    await loadPicture(url);
    expect(stub).not.toHaveBeenCalled();
    vi.stubGlobal("window", {
      crewDesktop: { loadPictureLink: real, testHook: true },
      __crewTestPictureLoad: stub,
    });
    expect(await loadPicture(url)).toEqual({ ok: false, error: "stub" });
  });
});
