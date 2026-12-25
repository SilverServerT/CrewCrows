import type { ChatAiImageMeta } from "./chatHistory";

/** Under an AI picture: which AI made it, whose AI that is, and its model. */
export function aiImageLabel(meta: ChatAiImageMeta, owner: string): string {
  return [
    meta.handle ? `@${meta.handle}` : "",
    meta.connection || "AI image",
    owner ? `${owner}'s AI` : "",
    meta.model ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
}
