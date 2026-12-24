import qrcode from "qrcode-generator";
import { accentPreset, backgroundVarsFor } from "./accent";
import type { ResolvedTheme } from "./theme";
import { phoneLabel, videoQualityPreset } from "./vdo";

/**
 * "Join from phone" (trial, 2026-12-24): the normal guest link with a small
 * phone look. The whole link has to fit in a QR code, so it uses VDO.Ninja's
 * short names and almost no styling. To remove the trial: this file, its
 * test, `PhoneJoinModal`, its button in `Sidebar` and the `qrcode-generator`
 * package.
 */

/**
 * Narrow (a phone held upright): chat in view under the pictures. The padding
 * makes VDO.Ninja's own layout leave room for it, and a closed chat needs all
 * three rules to show. Wide (held sideways) VDO.Ninja's own page stays: large
 * pictures and a chat button. The width decides, not `orientation`: an open
 * keyboard makes the page lower, which counts as landscape and closed the chat.
 */
const LAYOUT_CSS =
  "@media(max-width:600px){" +
  "#subControlButtons{padding-top:58vh!important;background:0!important}" +
  "#chatModule{display:flex!important;visibility:visible;opacity:1;inset:auto 0 62px!important;min-width:100%;height:56vh}" +
  "#chatBody{flex:1}" +
  "#chatbutton,#closeChat{display:none!important}}";

export type PhoneLook = { accent: string; theme: ResolvedTheme };

/** Crew's colours, as few as possible: every rule makes the code larger. */
function colourCss({ accent, theme }: PhoneLook): string {
  const preset = accentPreset(accent);
  const vars = backgroundVarsFor(preset, theme);
  const text = theme === "dark" ? "#e8f2ed" : "#16241f";
  return (
    `body{background:${vars["--bg-deep"]}!important}` +
    `#chatModule{background:${vars["--bg-panel"]}!important}` +
    `#chatModule *{background:0;color:${text}!important}` +
    `#chatModule .outMessage,#chatModule button{background:${theme === "dark" ? preset.strong : preset.light}!important}`
  );
}

const SHORT_NAMES: Record<string, string> = {
  room: "r",
  password: "p",
  label: "l",
  groupmode: "gm",
  autostart: "as",
  quality: "q",
  maxframerate: "mfr",
  showlabels: "sl",
  webcam: "wc",
  mute: "m",
  videomute: "vm",
};

const DESKTOP_ONLY = ["base64css", "cleanoutput", "hidechat", "getloudness"];

/**
 * Percent-encodes only what a link may not hold, so the code stays small, and
 * `@`: after a colon, scanners take it for a fake address and show plain text.
 */
function encodeValue(value: string): string {
  return encodeURIComponent(value)
    .replace(/%20/g, "+")
    .replace(/%(3A|3B|2C|2F)/g, (code) => decodeURIComponent(code));
}

/**
 * The phone is the camera of `displayName`: their only one, or a second one.
 * `visit` differs per code: a phone that still has the page open would only
 * see another part after the `#`, and then it doesn't load or join again.
 */
export function buildPhoneLink(guestLink: string, displayName: string, look: PhoneLook, visit: number): string {
  const url = new URL(guestLink);
  const small = videoQualityPreset("360p");
  const params = new Map([
    ...url.searchParams,
    ["label", phoneLabel(displayName)],
    ["quality", small.quality],
    ["ovb", small.ovb],
    ["mvb", small.mvb],
    ["rbr", small.rbr],
    ["mute", ""],
    ["videomute", ""],
    // Send no sound while it is silent: a muted phone otherwise uploads about 130 kbit/s per person.
    ["dtx", ""],
    // No header or settings button. The sound starts off, because the computer next to it already plays the call.
    ["hh", ""],
    ["ns", ""],
    ["ms", ""],
    // Keeps the pictures above the button bar, and so above the chat.
    ["controlbarspace", ""],
    ["css", colourCss(look) + LAYOUT_CSS],
  ]);
  for (const key of DESKTOP_ONLY) params.delete(key);
  const text = [...params]
    .map(([key, value]) => (SHORT_NAMES[key] ?? key) + (value ? `=${encodeValue(value)}` : ""))
    .join("&");
  // After the `#`, so the browser does not send the room and password to the web server.
  return `${url.origin}${url.pathname}?crew=${visit}#${text}`;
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
