import { getDesktop } from "./desktop";

export const CHAT_IMAGE_REF_PREFIX = "crew-image://";

export function isChatImageRef(src: string | undefined | null): boolean {
  return typeof src === "string" && src.startsWith(CHAT_IMAGE_REF_PREFIX);
}

/**
 * Persist a chat image locally through Electron's main process.
 * Returns a crew-image:// reference on success, or the original data URL
 * when running in a plain browser tab / on save failure (existing
 * localStorage size rules still apply to the fallback).
 */
export async function persistChatImage(dataUrl: string): Promise<string> {
  if (!dataUrl) return dataUrl;
  if (isChatImageRef(dataUrl)) return dataUrl;
  if (!dataUrl.startsWith("data:image/")) return dataUrl;
  const desktop = getDesktop();
  if (!desktop?.saveChatImage) return dataUrl;
  try {
    const result = await desktop.saveChatImage(dataUrl);
    if (result?.ok && isChatImageRef(result.ref)) return result.ref;
  } catch {
    // Fall back to the data URL (session-only if oversize).
  }
  return dataUrl;
}
