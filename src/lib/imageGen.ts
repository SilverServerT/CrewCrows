/**
 * Gemini image generation (native generateContent with image modality).
 *
 * Owner-only by construction: runs on THIS device with the locally saved
 * API key of an "image" connection — never shared with the crew and
 * never callable by peers. Requests go through the Electron
 * main-process fetch proxy when available (CORS-proof; the proxy
 * allows a large response for the base64 image), falling back to
 * renderer fetch in browser/dev/tests.
 */

import type { NetFetchFn } from "./connections";

export const DEFAULT_GEMINI_IMAGE_MODEL = "gemini-3.1-flash-lite-image";
export const IMAGE_GEN_TIMEOUT_MS = 120_000;

export type GenerateGeminiImageInput = {
  baseUrl: string;
  model?: string;
  apiKey: string;
  prompt: string;
};

export type GenerateGeminiImageDeps = {
  /** Main-process proxy transport (tests inject a fake). */
  netFetchFn?: NetFetchFn;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
};

export type GenerateGeminiImageResult =
  | { ok: true; dataUrl: string; text?: string }
  | { ok: false; error: string };

/** Build `{base}/v1beta/models/{model}:generateContent` (strips models/ prefix). */
export function geminiImageEndpoint(baseUrl: string, model?: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  const raw = (model ?? "").trim();
  const cleaned = (raw || DEFAULT_GEMINI_IMAGE_MODEL).replace(/^models\//, "");
  return `${base}/v1beta/models/${encodeURIComponent(cleaned)}:generateContent`;
}

type InlineData = { mimeType?: unknown; data?: unknown };
type Part = { text?: unknown; inlineData?: unknown; inline_data?: unknown };

/**
 * Parse a generateContent reply into either an image data URL (plus any
 * accompanying text) or an honest error. Pure — no network.
 */
export function parseGeminiImageResponse(
  bodyText: string,
): GenerateGeminiImageResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return { ok: false, error: "bad response — couldn't read Gemini's reply." };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: "bad response — couldn't read Gemini's reply." };
  }
  const candidates = (parsed as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    const feedback = (parsed as { promptFeedback?: unknown }).promptFeedback;
    const blocked =
      feedback &&
      typeof feedback === "object" &&
      typeof (feedback as { blockReason?: unknown }).blockReason === "string";
    return {
      ok: false,
      error: blocked
        ? "Gemini blocked the prompt — try rephrasing it."
        : "Gemini returned no image — try another prompt or model.",
    };
  }
  const content = (candidates[0] as { content?: unknown })?.content;
  const parts = (content as { parts?: unknown })?.parts;
  if (!Array.isArray(parts)) {
    return { ok: false, error: "Gemini returned no image — try another prompt or model." };
  }
  const texts: string[] = [];
  let image: { mimeType: string; data: string } | null = null;
  for (const rawPart of parts) {
    if (!rawPart || typeof rawPart !== "object") continue;
    const part = rawPart as Part;
    if (typeof part.text === "string" && part.text.trim()) {
      texts.push(part.text.trim());
    }
    const inline = (part.inlineData ?? part.inline_data) as
      | InlineData
      | undefined;
    if (
      inline &&
      typeof inline === "object" &&
      typeof inline.data === "string" &&
      inline.data.trim() &&
      !image
    ) {
      const mime =
        typeof inline.mimeType === "string" && inline.mimeType.startsWith("image/")
          ? inline.mimeType
          : typeof (inline as { mime_type?: unknown }).mime_type === "string" &&
              ((inline as { mime_type: string }).mime_type).startsWith("image/")
            ? (inline as { mime_type: string }).mime_type
            : "image/png";
      image = { mimeType: mime, data: inline.data.trim() };
    }
  }
  if (!image) {
    return {
      ok: false,
      error: texts.length > 0
        ? `Gemini answered with text instead of an image: ${texts.join(" ").slice(0, 200)}`
        : "Gemini returned no image — try another prompt or model.",
    };
  }
  return {
    ok: true,
    dataUrl: `data:${image.mimeType};base64,${image.data}`,
    ...(texts.length > 0 ? { text: texts.join(" ").slice(0, 500) } : {}),
  };
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "AbortError") return true;
  if (
    typeof err === "object" &&
    err !== null &&
    ((err as { name?: unknown }).name === "AbortError" ||
      (typeof (err as { message?: unknown }).message === "string" &&
        (err as { message: string }).message.includes("net:timeout")))
  ) {
    return true;
  }
  return false;
}

function bridgeNetFetch(): NetFetchFn | undefined {
  try {
    const fn = (
      globalThis as unknown as {
        window?: { crewDesktop?: { netFetch?: unknown } };
      }
    ).window?.crewDesktop?.netFetch;
    return typeof fn === "function" ? (fn as NetFetchFn) : undefined;
  } catch {
    return undefined;
  }
}

function statusError(status: number): string {
  if (status === 400) {
    return "Gemini rejected the request (HTTP 400) — try a different prompt or model.";
  }
  if (status === 401 || status === 403) {
    return `auth rejected (HTTP ${status}) — check the API key.`;
  }
  if (status === 404) {
    return "model not found (HTTP 404) — check the image model name.";
  }
  if (status === 429) {
    return "rate limited (HTTP 429) — try again shortly.";
  }
  return `Gemini answered HTTP ${status}.`;
}

export async function generateGeminiImage(
  input: GenerateGeminiImageInput,
  deps: GenerateGeminiImageDeps = {},
): Promise<GenerateGeminiImageResult> {
  const apiKey = input.apiKey.trim();
  if (!apiKey) {
    return { ok: false, error: "No API key saved for this image connection." };
  }
  const prompt = input.prompt.trim();
  if (!prompt) {
    return { ok: false, error: "Describe the image you want first." };
  }
  const url = geminiImageEndpoint(input.baseUrl, input.model);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-goog-api-key": apiKey,
  };
  const body = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
  });
  const timeoutMs = deps.timeoutMs ?? IMAGE_GEN_TIMEOUT_MS;
  const netFetchFn =
    deps.netFetchFn ?? (!deps.fetchFn ? bridgeNetFetch() : undefined);

  let status = 0;
  let bodyText = "";
  let truncated = false;
  if (netFetchFn) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res = await Promise.race([
        netFetchFn({ url, method: "POST", headers, body, timeoutMs }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new DOMException("aborted", "AbortError")),
            timeoutMs,
          );
        }),
      ]);
      status = res.status;
      bodyText = typeof res.bodyText === "string" ? res.bodyText : "";
      truncated = Boolean(res.truncated);
    } catch (err) {
      if (isAbortError(err)) {
        return { ok: false, error: "timeout — Gemini didn't answer in time." };
      }
      return { ok: false, error: "network — couldn't reach Gemini." };
    } finally {
      if (timer) clearTimeout(timer);
    }
  } else {
    const fetchFn = deps.fetchFn ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, {
        method: "POST",
        headers,
        body,
        credentials: "omit",
        signal: controller.signal,
      });
      status = res.status;
      try {
        bodyText = await res.text();
      } catch {
        bodyText = "";
      }
    } catch (err) {
      if (isAbortError(err)) {
        return { ok: false, error: "timeout — Gemini didn't answer in time." };
      }
      return { ok: false, error: "network — couldn't reach Gemini." };
    } finally {
      clearTimeout(timer);
    }
  }

  if (status < 200 || status >= 300) {
    return { ok: false, error: statusError(status) };
  }
  if (truncated) {
    return { ok: false, error: "Gemini's image response was too large to load." };
  }
  return parseGeminiImageResponse(bodyText);
}

// ---------------------------------------------------------------------------
// Cloudflare Workers AI image generation (/ai/run/<model>)
// ---------------------------------------------------------------------------

export const DEFAULT_CLOUDFLARE_IMAGE_MODEL =
  "@cf/black-forest-labs/flux-1-schnell";

export type GenerateCloudflareImageInput = {
  baseUrl: string;
  model?: string;
  apiKey: string;
  prompt: string;
};

export type GenerateCloudflareImageDeps = GenerateGeminiImageDeps;

export type GenerateCloudflareImageResult =
  | { ok: true; dataUrl: string; text?: string }
  | { ok: false; error: string };

/**
 * Build `{accountBase}/ai/run/{model}`. Accepts the account root
 * (`.../accounts/<id>`) or an OpenAI-compatible base ending in `/ai/v1`
 * (which is stripped back to the account root). Model path segments keep
 * their slashes (e.g. `@cf/black-forest-labs/flux-1-schnell`).
 */
export function cloudflareImageEndpoint(
  baseUrl: string,
  model?: string,
): string {
  let base = baseUrl.trim().replace(/\/+$/, "");
  if (/\/ai\/v1$/i.test(base)) base = base.replace(/\/ai\/v1$/i, "");
  const raw = (model ?? "").trim().replace(/^\/+/, "");
  const cleaned = raw || DEFAULT_CLOUDFLARE_IMAGE_MODEL;
  const encoded = cleaned
    .split("/")
    .map((seg) => encodeURIComponent(seg).replace(/%40/g, "@"))
    .join("/");
  return `${base}/ai/run/${encoded}`;
}

function cloudflareErrorDetail(errors: unknown): string {
  if (typeof errors === "string") return errors.trim();
  if (!Array.isArray(errors)) return "";
  const parts: string[] = [];
  for (const item of errors) {
    if (typeof item === "string") {
      if (item.trim()) parts.push(item.trim());
      continue;
    }
    if (item && typeof item === "object") {
      const rec = item as { message?: unknown; code?: unknown };
      const msg = typeof rec.message === "string" ? rec.message.trim() : "";
      const code =
        typeof rec.code === "number" || typeof rec.code === "string"
          ? String(rec.code)
          : "";
      if (msg) parts.push(code ? `${msg} (code ${code})` : msg);
      else if (code) parts.push(`code ${code}`);
    }
  }
  return parts.join("; ");
}

/**
 * Parse a Workers AI `/ai/run/<model>` reply. Image models return
 * `{ result: { image: "<base64>" }, success: true, errors: [] }` (or an
 * already-formed data URL in `result.image`). Pure — no network.
 */
export function parseCloudflareImageResponse(
  bodyText: string,
): GenerateCloudflareImageResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return {
      ok: false,
      error: "bad response — couldn't read Cloudflare's reply.",
    };
  }
  if (!parsed || typeof parsed !== "object") {
    return {
      ok: false,
      error: "bad response — couldn't read Cloudflare's reply.",
    };
  }
  const rec = parsed as {
    success?: unknown;
    errors?: unknown;
    result?: unknown;
  };
  const detail = cloudflareErrorDetail(rec.errors);
  if (rec.success === false || (detail && !rec.result)) {
    return {
      ok: false,
      error: detail
        ? `Cloudflare rejected the request: ${detail.slice(0, 300)}`
        : "Cloudflare returned no image — try another prompt or model.",
    };
  }
  const result = rec.result;
  let image = "";
  if (typeof result === "string") {
    image = result.trim();
  } else if (result && typeof result === "object") {
    const raw = (result as { image?: unknown }).image;
    if (typeof raw === "string") image = raw.trim();
  }
  if (!image) {
    return {
      ok: false,
      error: detail
        ? `Cloudflare rejected the request: ${detail.slice(0, 300)}`
        : "Cloudflare returned no image — try another prompt or model.",
    };
  }
  const dataUrl = image.startsWith("data:")
    ? image
    : `data:image/jpeg;base64,${image}`;
  return { ok: true, dataUrl };
}

function cloudflareStatusError(status: number): string {
  if (status === 400) {
    return "auth rejected or bad request (HTTP 400) — check API token/account id and the image model name.";
  }
  if (status === 401 || status === 403) {
    return `auth rejected (HTTP ${status}) — check the API token.`;
  }
  if (status === 404) {
    return "model not found (HTTP 404) — check the image model name.";
  }
  if (status === 429) {
    return "rate limited (HTTP 429) — try again shortly.";
  }
  return `Cloudflare answered HTTP ${status}.`;
}

export async function generateCloudflareImage(
  input: GenerateCloudflareImageInput,
  deps: GenerateCloudflareImageDeps = {},
): Promise<GenerateCloudflareImageResult> {
  const apiKey = input.apiKey.trim();
  if (!apiKey) {
    return { ok: false, error: "No API key saved for this image connection." };
  }
  const prompt = input.prompt.trim();
  if (!prompt) {
    return { ok: false, error: "Describe the image you want first." };
  }
  const url = cloudflareImageEndpoint(input.baseUrl, input.model);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };
  const body = JSON.stringify({ prompt });
  const timeoutMs = deps.timeoutMs ?? IMAGE_GEN_TIMEOUT_MS;
  const netFetchFn =
    deps.netFetchFn ?? (!deps.fetchFn ? bridgeNetFetch() : undefined);

  let status = 0;
  let bodyText = "";
  let truncated = false;
  if (netFetchFn) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res = await Promise.race([
        netFetchFn({ url, method: "POST", headers, body, timeoutMs }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new DOMException("aborted", "AbortError")),
            timeoutMs,
          );
        }),
      ]);
      status = res.status;
      bodyText = typeof res.bodyText === "string" ? res.bodyText : "";
      truncated = Boolean(res.truncated);
    } catch (err) {
      if (isAbortError(err)) {
        return { ok: false, error: "timeout — Cloudflare didn't answer in time." };
      }
      return { ok: false, error: "network — couldn't reach Cloudflare." };
    } finally {
      if (timer) clearTimeout(timer);
    }
  } else {
    const fetchFn = deps.fetchFn ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, {
        method: "POST",
        headers,
        body,
        credentials: "omit",
        signal: controller.signal,
      });
      status = res.status;
      try {
        bodyText = await res.text();
      } catch {
        bodyText = "";
      }
    } catch (err) {
      if (isAbortError(err)) {
        return { ok: false, error: "timeout — Cloudflare didn't answer in time." };
      }
      return { ok: false, error: "network — couldn't reach Cloudflare." };
    } finally {
      clearTimeout(timer);
    }
  }

  if (status < 200 || status >= 300) {
    return { ok: false, error: cloudflareStatusError(status) };
  }
  if (truncated) {
    return {
      ok: false,
      error: "Cloudflare's image response was too large to load.",
    };
  }
  return parseCloudflareImageResponse(bodyText);
}
