import { useCallback, useRef } from "react";
import { agentHandleFor } from "../lib/agentHandles";
import { getSecret } from "../lib/connectionSecrets";
import {
  isConnectionEnabled,
  loadConnections,
  type ConnectionEntry,
} from "../lib/connections";
import { templateById } from "../lib/connectionTemplates";
import { effectivePictureModel, pictureConnections } from "../lib/pictureBots";
import { prepareLocalGpuFor } from "../lib/localGpu";
import { dataUrlToChatImage } from "../lib/image";
import {
  DEFAULT_CLOUDFLARE_IMAGE_MODEL,
  DEFAULT_GEMINI_IMAGE_MODEL,
  generateCloudflareImage,
  generateComfyImage,
  generateGeminiImage,
  probeComfyServer,
  warmComfyModel,
} from "../lib/imageGen";
import type { ChatAiImageMeta } from "../lib/chatHistory";

/**
 * Image connections usable in the chat AI-image bar: enabled, and either
 * a no-auth local provider (ComfyUI) or one with a saved key.
 */
export function isImageConnectionReady(c: ConnectionEntry): boolean {
  if (c.kind !== "image" || !isConnectionEnabled(c)) return false;
  const template = templateById(c.templateId ?? undefined);
  if (template?.auth.type === "none") return true;
  return Boolean(getSecret(c.id)?.secret);
}

export type SendChatImage = (
  dataUrl: string,
  name: string,
  aiImage?: ChatAiImageMeta,
) => void;

export function useChatImageGen(sendChatImage: SendChatImage) {
  const comfyWarmedRef = useRef<Set<string>>(new Set());
  const comfyWarmingRef = useRef<Set<string>>(new Set());

  // GPU-aware local model preload: when the selected image connection is
  // ComfyUI, free other local GPU backends (e.g. Ollama) first, then warm
  // the checkpoint so it stays loaded and fits in the shared GPU memory.
  const warmImageConnection = useCallback((connectionId?: string) => {
    const all = loadConnections();
    const targets = connectionId
      ? all.filter((c) => c.id === connectionId)
      : all.filter(
          (c) =>
            c.kind === "image" &&
            c.templateId === "comfyui-image" &&
            isConnectionEnabled(c),
        );
    for (const c of targets) {
      if (
        c.kind !== "image" ||
        c.templateId !== "comfyui-image" ||
        !isConnectionEnabled(c)
      ) {
        continue;
      }
      const model = (c.model ?? "").trim();
      const key = `${c.url}\u0000${model}`;
      if (
        comfyWarmedRef.current.has(key) ||
        comfyWarmingRef.current.has(key)
      ) {
        continue;
      }
      comfyWarmingRef.current.add(key);
      const secret = getSecret(c.id);
      void (async () => {
        try {
          // Probe reachability before evicting Ollama so a stopped ComfyUI
          // never frees another local backend's model for nothing.
          const reachable = await probeComfyServer({
            baseUrl: c.url,
            apiKey: secret?.secret,
          });
          if (!reachable.ok) return;
          await prepareLocalGpuFor(c, all);
          const res = await warmComfyModel({
            baseUrl: c.url,
            model: model || undefined,
            apiKey: secret?.secret,
          });
          if (res.ok) comfyWarmedRef.current.add(key);
        } finally {
          comfyWarmingRef.current.delete(key);
        }
      })();
    }
  }, []);

  // Owner-only image generation: uses a local image connection
  // and its saved key on THIS device (never shared with the crew).
  const generateChatImage = useCallback(
    async (
      prompt: string,
      connectionId?: string,
      // Ended agent work: nothing is requested or posted any more.
      signal?: AbortSignal,
      // The model the owner was asked about; a change since then stops it.
      approvedModel?: string,
    ): Promise<{ ok: boolean; error?: string }> => {
      const all = loadConnections();
      const pictures = pictureConnections(all);
      const conn = connectionId
        ? pictures.find((c) => c.id === connectionId)
        : pictures.find(isImageConnectionReady);
      if (!conn || !isConnectionEnabled(conn)) {
        return {
          ok: false,
          error:
            "Add an image connection in Settings → Connections first (owner-only — runs on this device).",
        };
      }
      if (
        conn.templateId !== "gemini-image" &&
        conn.templateId !== "cloudflare-image" &&
        conn.templateId !== "comfyui-image"
      ) {
        return {
          ok: false,
          error: "This image connection provider isn't supported in chat yet.",
        };
      }
      const template = templateById(conn.templateId ?? undefined);
      const needsSecret = template ? template.auth.type !== "none" : true;
      const secret = getSecret(conn.id);
      if (needsSecret && !secret?.secret) {
        return {
          ok: false,
          error:
            "That image connection has no API key saved — edit it in Settings → Connections.",
        };
      }
      if (
        approvedModel !== undefined &&
        approvedModel !== effectivePictureModel(conn)
      ) {
        return { ok: false, error: "The picture model changed. Ask again." };
      }
      const isCloudflare = conn.templateId === "cloudflare-image";
      const isComfy = conn.templateId === "comfyui-image";
      if (isComfy) {
        // Same-GPU coordination: unload local Ollama models before ComfyUI runs.
        await prepareLocalGpuFor(conn, all);
      }
      signal?.throwIfAborted();
      const model = isComfy
        ? conn.model || ""
        : isCloudflare
          ? conn.model || DEFAULT_CLOUDFLARE_IMAGE_MODEL
          : conn.model || DEFAULT_GEMINI_IMAGE_MODEL;
      const result = isComfy
        ? await generateComfyImage({
            baseUrl: conn.url,
            model: model || undefined,
            apiKey: secret?.secret,
            prompt,
          })
        : isCloudflare
          ? await generateCloudflareImage({
              baseUrl: conn.url,
              model,
              apiKey: secret?.secret ?? "",
              prompt,
            })
          : await generateGeminiImage({
              baseUrl: conn.url,
              model,
              apiKey: secret?.secret ?? "",
              prompt,
            });
      if (!result.ok) return { ok: false, error: result.error };
      const metaModel = isComfy
        ? ("model" in result ? result.model : undefined) ||
          model ||
          "default checkpoint"
        : model;
      if (isComfy) {
        comfyWarmedRef.current.add(
          `${conn.url}\u0000${(conn.model ?? "").trim()}`,
        );
      }
      try {
        const dataUrl = await dataUrlToChatImage(result.dataUrl);
        if (signal?.aborted) return { ok: false, error: "Ended." };
        const stamp = new Date()
          .toISOString()
          .replace(/[:.]/g, "-")
          .slice(0, 19);
        sendChatImage(
          dataUrl,
          `${isComfy ? "comfyui" : isCloudflare ? "cloudflare" : "gemini"}-${stamp}.jpg`,
          {
            prompt: prompt.trim(),
            connection: conn.name,
            model: metaModel,
            handle: agentHandleFor(conn, all),
          },
        );
        return { ok: true };
      } catch {
        return {
          ok: false,
          error: "Couldn't prepare the generated image for chat.",
        };
      }
    },
    [sendChatImage],
  );

  return { generateChatImage, warmImageConnection };
}
