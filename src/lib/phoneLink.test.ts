import { describe, expect, it } from "vitest";
import { buildPhoneLink, phoneQr } from "./phoneLink";
import { buildStandaloneVdoLink } from "./vdo";

const guestLink = buildStandaloneVdoLink({
  channel: { id: "general", name: "General", mode: "video" },
  room: `crew-${"r".repeat(40)}`,
  password: "p".repeat(40),
  accent: "green",
  layout: "stack",
});
const phone = new URL(buildPhoneLink(guestLink));
const guest = new URL(guestLink);

describe("buildPhoneLink", () => {
  it("joins the same room and channel", () => {
    for (const key of ["room", "password", "group"]) {
      expect(phone.searchParams.get(key)).toBe(guest.searchParams.get(key));
    }
  });

  it("starts with the mic and camera off", () => {
    expect(phone.searchParams.has("mute")).toBe(true);
    expect(phone.searchParams.has("videomute")).toBe(true);
  });

  it("shows VDO's buttons and chat, which the desktop link hides", () => {
    expect(phone.searchParams.has("cleanoutput")).toBe(false);
    expect(phone.searchParams.has("hidechat")).toBe(false);
  });

  it("keeps peers' websites and files out", () => {
    expect(phone.searchParams.has("nif")).toBe(true);
    expect(phone.searchParams.has("nofiles")).toBe(true);
  });

  it("uses little mobile data", () => {
    expect(phone.searchParams.get("quality")).toBe("2");
    expect(phone.searchParams.get("mvb")).toBe("600");
  });

  it("fits a QR code a phone can still read, also with a long room and password", () => {
    // Version 27 is 125 dots wide.
    expect(phoneQr(phone.href)?.size).toBeLessThanOrEqual(125);
  });

  it("sizes only the pictures, not VDO's hidden video that covers voice rooms", () => {
    const css = atob(phone.searchParams.get("base64css") ?? "");
    expect(css).toContain("#gridlayout video");
    expect(css).not.toMatch(/(^|[,}])video\b/);
  });
});

describe("phoneQr", () => {
  it("gives null for a link that no QR code can hold", () => {
    expect(phoneQr(`https://vdo.ninja/?room=${"r".repeat(3000)}`)).toBeNull();
  });
});
