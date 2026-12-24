import qrcode from "qrcode-generator";
import { videoQualityPreset } from "./vdo";

/**
 * "Join from phone" (trial, 2026-12-24): the normal guest link with a small
 * phone look. The look must stay short, because the whole link has to fit in
 * a QR code. To remove the trial: this file, its test, `PhoneJoinModal`, its
 * button in `Sidebar` and the `qrcode-generator` package.
 */
const PHONE_CSS = [
  "body,#main{background:#101814!important}",
  "#header,#head1,#mutespeakerbutton,#settingsbutton{display:none!important}",
  "#gridlayout{position:fixed!important;inset:8px 8px 68px!important;width:auto!important;height:auto!important;display:grid!important;grid-auto-rows:1fr;gap:8px}",
  "#gridlayout>*,.holder,#gridlayout video{position:relative!important;inset:0!important;width:100%!important;height:100%!important;object-fit:cover!important}",
  "#subControlButtons{position:fixed;inset:auto 0 12px!important;display:flex!important;gap:16px;justify-content:center;background:0!important}",
  ".float{width:44px!important;height:44px!important;border-radius:50%!important;font-size:18px!important}",
  "#chatModule{bottom:64px!important}",
  "#chatModule *{background:#16261f!important;color:#e8f2ed!important}",
  "@media(orientation:landscape){#gridlayout{grid-auto-flow:column;grid-auto-columns:1fr}}",
].join("");

export function buildPhoneLink(guestLink: string): string {
  const url = new URL(guestLink);
  for (const key of ["cleanoutput", "hidechat", "getloudness"]) {
    url.searchParams.delete(key);
  }
  const small = videoQualityPreset("360p");
  url.searchParams.set("label", "Phone");
  url.searchParams.set("quality", small.quality);
  url.searchParams.set("ovb", small.ovb);
  url.searchParams.set("mvb", small.mvb);
  url.searchParams.set("rbr", small.rbr);
  url.searchParams.set("mute", "");
  url.searchParams.set("videomute", "");
  url.searchParams.set("base64css", btoa(PHONE_CSS));
  return url.toString();
}

/** The most bytes the largest QR code holds at its lowest error correction. */
const MAX_QR_BYTES = 2953;

/** The dark dots as one SVG path on a grid of `size` by `size`, or null if the text is too long. */
export function phoneQr(text: string): { size: number; path: string } | null {
  if (new TextEncoder().encode(text).length > MAX_QR_BYTES) return null;
  const qr = qrcode(0, "L");
  qr.addData(text, "Byte");
  qr.make();
  const size = qr.getModuleCount();
  let path = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) if (qr.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
  }
  return { size, path };
}
