import { describe, expect, it } from "vitest";
import { buildPhoneLink, phoneQr, readableText } from "./phoneLink";
import { buildStandaloneVdoLink } from "./vdo";

const guestLink = buildStandaloneVdoLink({
  channel: { id: "general", name: "General", mode: "video" },
  room: `crew-${"r".repeat(40)}`,
  password: "p".repeat(40),
  accent: "green",
  layout: "stack",
});
const code = (visit: number) => ({ visit, streamID: "crewph0a1b2c", key: "k3y" });
const link = buildPhoneLink(guestLink, "Alex", { accent: "green", theme: "dark" }, code(1));
const phone = new URL(link);
/** VDO.Ninja reads the part after `#` the same way as normal parameters. */
const params = new URLSearchParams(phone.hash.slice(1));
const guest = new URL(guestLink).searchParams;

describe("buildPhoneLink", () => {
  it("joins the same room and channel", () => {
    expect(params.get("r")).toBe(guest.get("room"));
    expect(params.get("p")).toBe(guest.get("password"));
    expect(params.get("group")).toBe(guest.get("group"));
    expect(params.has("gm")).toBe(guest.has("groupmode"));
  });

  it("keeps the room and password away from the web server", () => {
    expect(phone.origin + phone.pathname + phone.search).toBe("https://vdo.ninja/?crew=1");
  });

  it("differs before the # per code, so a page that is still open loads again", () => {
    const before = (visit: number) =>
      buildPhoneLink(guestLink, "Alex", { accent: "green", theme: "dark" }, code(visit)).split("#")[0];
    expect(before(1)).not.toBe(before(2));
  });

  it("joins under the owner's name, but not exactly, or Crew takes it for the desktop app", () => {
    expect(params.get("l")).toBe("Alex (phone)");
  });

  it("shows the owner's own picture, so they can aim the camera", () => {
    expect(params.has("np")).toBe(false);
  });

  it("starts with the sound off, with a button to turn it on", () => {
    expect(params.has("ms")).toBe(true);
    expect(params.has("nsb")).toBe(false);
  });

  it("starts with the mic and camera off", () => {
    expect(params.has("m")).toBe(true);
    expect(params.has("vm")).toBe(true);
  });

  it("shows VDO's buttons and chat, which the desktop link hides", () => {
    expect(params.has("cleanoutput")).toBe(false);
    expect(params.has("hidechat")).toBe(false);
    expect(params.has("base64css")).toBe(false);
  });

  it("keeps the room when the page reloads", () => {
    // VDO.Ninja then rewrites the address by cutting at `?` and `&`, and each part at its first two `=`.
    const parts = link.replace("?", "&").split("&").map((part) => part.split("="));
    expect(parts.every((part) => part.length <= 2)).toBe(true);
  });

  it("joins as the stream Crew knows this code by", () => {
    expect(params.get("push")).toBe("crewph0a1b2c");
  });

  it("can only be ended with the owner's key", () => {
    expect(params.get("remote")).toBe("k3y");
  });

  it("keeps peers' websites and files out", () => {
    expect(params.has("nif")).toBe(true);
    expect(params.has("nofiles")).toBe(true);
  });

  it("uses little mobile data, and sends no silence while muted", () => {
    expect(params.get("q")).toBe("2");
    expect(params.get("mvb")).toBe("600");
    expect(params.has("dtx")).toBe(true);
  });

  it("carries a room and password with special characters intact", () => {
    const odd = new URL(guestLink);
    odd.searchParams.set("room", "a+b c&d");
    odd.searchParams.set("password", "p#1?%=é");
    const read = new URLSearchParams(new URL(buildPhoneLink(odd.href, "Zoë & co", { accent: "green", theme: "dark" }, code(1))).hash.slice(1));
    expect(read.get("r")).toBe("a+b c&d");
    expect(read.get("p")).toBe("p#1?%=é");
    expect(read.get("l")).toBe("Zoë & co (phone)");
  });

  it("uses only characters every phone camera accepts in a link", () => {
    expect(link).toMatch(/^https:\/\/vdo\.ninja\/\?crew=1#[A-Za-z0-9\-._~!$&'()*+,;=:@/%]+$/);
  });

  it("does not look like a fake address, which scanners show as plain text", () => {
    // ZXing's check: a name and an @ after a colon, as in https://bank.com@evil.com.
    expect(link).not.toMatch(/:\/*([^/@]+)@[^/]+/);
    expect(link).not.toContain("@");
  });

  it("fits a small QR code, also with a long room and password", () => {
    // Version 22 is 105 dots wide.
    expect(phoneQr(link)?.size).toBeLessThanOrEqual(105);
  });

  it("uses Crew's own colours, dark or light", () => {
    const css = (accent: string, theme: "dark" | "light") =>
      new URLSearchParams(new URL(buildPhoneLink(guestLink, "Alex", { accent, theme }, code(1))).hash.slice(1)).get("css");
    expect(css("ocean", "dark")).toContain("#2f7fc4");
    expect(css("green", "dark")).toContain("#2f9a74");
    expect(css("green", "light")).not.toBe(css("green", "dark"));
  });

  it("beats the grey VDO.Ninja uses on a phone in dark mode", () => {
    expect(params.get("css")).toContain("#main #chatModule{background:");
  });

  it("puts the chat below the pictures on a narrow page, also with the keyboard open", () => {
    const css = params.get("css") ?? "";
    expect(css).toMatch(/@media\(max-width:600px\)\{.*#chatModule\{.*\}\}$/);
    // An open keyboard makes an upright phone count as landscape.
    expect(css).not.toContain("orientation");
    // Without this VDO.Ninja puts a single picture behind the chat.
    expect(params.has("controlbarspace")).toBe(true);
  });
});

describe("readableText", () => {
  it("is dark on a light colour and light on a dark one", () => {
    expect(readableText("#ecb461")).toBe("#16241f");
    expect(readableText("#1c5641")).toBe("#e8f2ed");
  });
});

describe("phoneQr", () => {
  it("gives null for a link that no QR code can hold", () => {
    expect(phoneQr(`https://vdo.ninja/?room=${"r".repeat(3000)}`)).toBeNull();
  });
});
