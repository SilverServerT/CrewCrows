import qrcode from "qrcode-generator";
import { accentPreset, backgroundVarsFor } from "./accent";
import type { ResolvedTheme } from "./theme";
import type { PhoneCode } from "./ownPhones";
import { phoneLabel, videoQualityPreset } from "./vdo";

/**
 * "Join from phone" (trial, 2026-12-24): the normal guest link with a small
 * phone look. The whole link has to fit in a QR code, so it uses VDO.Ninja's
 * short names and almost no styling. To remove the trial: this file,
 * `ownPhones.ts`, their tests, `useOwnPhones`, `PhoneJoinModal`, its button in
 * `Sidebar`, `endPhone` in `vdo.ts` and the `qrcode-generator` package.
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
  "#subControlButtons{padding-top:58vh!important;background:0!important;border:0!important;box-shadow:none!important}" +
  "#chatModule{display:flex!important;visibility:visible;opacity:1;inset:auto 0 62px!important;min-width:100%;height:56vh}" +
  "#chatBody{flex:1}" +
  "#chatbutton,#closeChat{display:none!important}}";

export type PhoneLook = { accent: string; theme: ResolvedTheme };

const DARK_TEXT = "#16241f";
const LIGHT_TEXT = "#e8f2ed";

/** The text colour that reads best on `background` ("#rrggbb"), by WCAG contrast. */
export function readableText(background: string): string {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => {
      const c = parseInt(hex.slice(at, at + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (text: string) => {
    const [low, high] = [luminance(text), luminance(background)].sort((a, b) => a - b);
    return (high! + 0.05) / (low! + 0.05);
  };
  return contrast(DARK_TEXT) >= contrast(LIGHT_TEXT) ? DARK_TEXT : LIGHT_TEXT;
}

/**
 * Crew's colours, as few as possible: every rule makes the code larger. `#main`
 * is the page's body; it beats the grey VDO.Ninja uses on a phone in dark mode.
 */
function colourCss({ accent, theme }: PhoneLook): string {
  const preset = accentPreset(accent);
  const vars = backgroundVarsFor(preset, theme);
  const text = theme === "dark" ? LIGHT_TEXT : DARK_TEXT;
  const own = theme === "dark" ? preset.strong : preset.light;
  const chat = "#main #chatModule";
  return (
    `body{background:${vars["--bg-deep"]}!important}` +
    `${chat}{background:${vars["--bg-panel"]}!important}` +
    `${chat} *{background:0;color:${text}!important}` +
    `${chat} :is(button,button *,.outMessage,.outMessage *){background:${own}!important;color:${readableText(own)}!important}`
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
 * `code.visit` differs per code: a phone that still has the page open would only
 * see another part after the `#`, and then it doesn't load or join again.
 */
export function buildPhoneLink(guestLink: string, displayName: string, look: PhoneLook, code: PhoneCode): string {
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
    // Lets Crew, and nobody without this key, end this page when a newer one joins (`ownPhones.ts`).
    ["remote", code.key],
    ["push", code.streamID],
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
  // The `_` keeps the room: when the page reloads, VDO.Ninja splits the address at each `&` and drops what follows a
  // second `=`, which would be the room in `crew=1#r=room`.
  return `${url.origin}${url.pathname}?crew=${code.visit}#_&${text}`;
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
