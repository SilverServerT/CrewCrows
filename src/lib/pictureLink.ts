/**
 * Picture links in chat (`![alt](https://…)`). The renderer never loads the
 * address itself: main fetches it on the viewer's click (electron/pictureLink.cjs)
 * and only a re-encoded bitmap reaches the page.
 */
import { getDesktop, type PictureLinkResult } from "./desktop";
import { fileToChatImage } from "./image";
import { tokenizeMessageLinks, type MessageChunk } from "./links";

export type PictureChunk = { type: "picture"; alt: string; href: string };
export type ChatChunk = MessageChunk | PictureChunk;
type TextOrPicture = { type: "text"; text: string } | PictureChunk;

export const PICTURE_LOAD_FAILED = "Couldn't load the picture.";

const MAX_URL_LENGTH = 2048;
const OPENER = /!\[([^[\]\n]{0,300})\]\((?=https:\/\/)/gi;
const TITLE_AND_CLOSE = /^[ \t]*(?:"[^"\n]{0,200}"[ \t]*)?\)/;

/** The URL at `start` and where its link ends; null when it never closes. */
function readTarget(text: string, start: number) {
  let depth = 0;
  const limit = Math.min(text.length, start + MAX_URL_LENGTH + 1);
  for (let at = start; at < limit; at += 1) {
    const ch = text[at] as string;
    if (ch === "(") depth += 1;
    else if (ch === ")" && depth > 0) depth -= 1;
    else if (ch === ")" || /[\s<>"]/.test(ch)) {
      const close = TITLE_AND_CLOSE.exec(text.slice(at, at + 220));
      if (!close || depth > 0 || at - start > MAX_URL_LENGTH) return null;
      return { href: text.slice(start, at), end: at + close[0].length };
    }
  }
  return null;
}

/** The address's host as the browser reads it; "" when it has none. */
export function pictureHost(href: string): string {
  try {
    return new URL(href).hostname;
  } catch {
    return "";
  }
}

export function splitPictureLinks(text: string): TextOrPicture[] {
  const chunks: TextOrPicture[] = [];
  let last = 0;
  for (const match of text.matchAll(OPENER)) {
    if (match.index < last) continue;
    const target = readTarget(text, match.index + match[0].length);
    if (!target || !pictureHost(target.href)) continue;
    if (match.index > last) {
      chunks.push({ type: "text", text: text.slice(last, match.index) });
    }
    chunks.push({ type: "picture", alt: match[1] ?? "", href: target.href });
    last = target.end;
  }
  if (last < text.length) chunks.push({ type: "text", text: text.slice(last) });
  return chunks;
}

/** A message as text, links and picture links. */
export function tokenizeMessage(text: string): ChatChunk[] {
  return splitPictureLinks(text).flatMap((chunk): ChatChunk[] =>
    chunk.type === "text" ? tokenizeMessageLinks(chunk.text) : [chunk],
  );
}

type TestLoader = (url: string) => Promise<PictureLinkResult>;

/** Main's loader; isolated UI QA (--test-hook) may put a stub in its place. */
function pictureLoader(): TestLoader | undefined {
  const desktop = getDesktop();
  const stub = desktop?.testHook
    ? (window as { __crewTestPictureLoad?: TestLoader }).__crewTestPictureLoad
    : undefined;
  return stub ?? desktop?.loadPictureLink;
}

export function canLoadPictures(): boolean {
  return typeof window !== "undefined" && Boolean(getDesktop()?.loadPictureLink);
}

/** Call only from a click. Resolves to a local data URL, never a remote one. */
export async function loadPicture(
  url: string,
): Promise<{ ok: true; src: string } | { ok: false; error: string }> {
  const failed = { ok: false as const, error: PICTURE_LOAD_FAILED };
  try {
    const load = pictureLoader();
    if (!load) return failed;
    const result = await load(url);
    if (!result.ok) return { ok: false, error: result.error };
    const file = new File([result.bytes], "picture", { type: result.mime });
    return { ok: true, src: await fileToChatImage(file, "#ffffff") };
  } catch (error) {
    console.warn("Picture link could not be shown:", error);
    return failed;
  }
}
