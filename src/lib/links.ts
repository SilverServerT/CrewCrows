/**
 * Splits chat text into plain-text and link chunks so URLs/emails in
 * messages render as clickable anchors. Trailing sentence punctuation
 * and unbalanced closing brackets stay outside the link.
 */

export type MessageChunk =
  | { type: "text"; text: string }
  | { type: "link"; text: string; href: string };

const LINK_RE =
  /((?:https?:\/\/|www\.)[^\s<>"']+)|([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/gi;

function trimTrailingPunctuation(url: string): string {
  let end = url.length;
  while (end > 0) {
    const ch = url[end - 1] as string;
    if (/[.,;:!?'"`»›]/.test(ch)) {
      end -= 1;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      const open = ch === ")" ? "(" : ch === "]" ? "[" : "{";
      const slice = url.slice(0, end);
      const opens = slice.split(open).length - 1;
      const closes = slice.split(ch).length - 1;
      if (closes > opens) {
        end -= 1;
        continue;
      }
    }
    break;
  }
  return url.slice(0, end);
}

export function tokenizeMessageLinks(text: string): MessageChunk[] {
  if (!text) return [];
  const chunks: MessageChunk[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK_RE)) {
    const index = match.index ?? 0;
    const trimmed = trimTrailingPunctuation(match[0]);
    if (!trimmed || trimmed.toLowerCase() === "www.") continue;
    if (index > last) {
      chunks.push({ type: "text", text: text.slice(last, index) });
    }
    const href =
      match[1] === undefined
        ? `mailto:${trimmed}`
        : /^www\./i.test(trimmed)
          ? `https://${trimmed}`
          : trimmed;
    chunks.push({ type: "link", text: trimmed, href });
    last = index + trimmed.length;
  }
  if (last < text.length) {
    chunks.push({ type: "text", text: text.slice(last) });
  }
  return chunks.length > 0 ? chunks : [{ type: "text", text }];
}
