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

// ---------------------------------------------------------------------------
// ComfyUI local image generation (/prompt -> /history -> /view)
// ---------------------------------------------------------------------------

export const COMFYUI_GEN_TIMEOUT_MS = 180_000;
export const COMFYUI_POLL_INTERVAL_MS = 750;
export const COMFYUI_DEFAULT_WIDTH = 1024;
export const COMFYUI_DEFAULT_HEIGHT = 1024;

export type GenerateComfyImageInput = {
  baseUrl: string;
  /** Checkpoint filename; blank = first installed from /models/checkpoints. */
  model?: string;
  apiKey?: string;
  prompt: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  seed?: number;
  steps?: number;
  cfg?: number;
};

export type GenerateComfyImageDeps = GenerateGeminiImageDeps & {
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

export type GenerateComfyImageResult =
  | { ok: true; dataUrl: string; model?: string }
  | { ok: false; error: string };

/** Build a standard SDXL/checkpoint txt2img ComfyUI API workflow. */
export function buildComfyWorkflow(input: {
  model: string;
  prompt: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  seed?: number;
  steps?: number;
  cfg?: number;
}): Record<string, unknown> {
  const seed =
    typeof input.seed === "number" && Number.isFinite(input.seed)
      ? Math.max(0, Math.floor(input.seed))
      : Math.floor(Math.random() * 2_000_000_000);
  return {
    "1": {
      class_type: "CheckpointLoaderSimple",
      inputs: { ckpt_name: input.model },
    },
    "2": {
      class_type: "CLIPTextEncode",
      inputs: { text: input.prompt, clip: ["1", 1] },
    },
    "3": {
      class_type: "CLIPTextEncode",
      inputs: {
        text:
          input.negativePrompt ??
          "low quality, blurry, deformed, watermark, text",
        clip: ["1", 1],
      },
    },
    "4": {
      class_type: "EmptyLatentImage",
      inputs: {
        width: input.width ?? COMFYUI_DEFAULT_WIDTH,
        height: input.height ?? COMFYUI_DEFAULT_HEIGHT,
        batch_size: 1,
      },
    },
    "5": {
      class_type: "KSampler",
      inputs: {
        seed,
        steps: input.steps ?? 28,
        cfg: input.cfg ?? 6.5,
        sampler_name: "dpmpp_2m",
        scheduler: "karras",
        denoise: 1,
        model: ["1", 0],
        positive: ["2", 0],
        negative: ["3", 0],
        latent_image: ["4", 0],
      },
    },
    "6": {
      class_type: "VAEDecode",
      inputs: { samples: ["5", 0], vae: ["1", 2] },
    },
    "7": {
      class_type: "SaveImage",
      inputs: { filename_prefix: "CrewAI", images: ["6", 0] },
    },
  };
}

type ComfyRaw = {
  ok: true;
  status: number;
  bodyText: string;
  bodyBase64?: string;
  truncated?: boolean;
};
type ComfyRawResult = ComfyRaw | { ok: false; error: string };

function comfyBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function comfyRequest(
  url: string,
  opts: {
    method: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
    timeoutMs: number;
    responseType?: "text" | "base64";
  },
  deps: GenerateComfyImageDeps,
): Promise<ComfyRawResult> {
  const netFetchFn =
    deps.netFetchFn ?? (!deps.fetchFn ? bridgeNetFetch() : undefined);
  const responseType = opts.responseType ?? "text";
  const timeoutMs = Math.max(1000, opts.timeoutMs);
  if (netFetchFn) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res = await Promise.race([
        netFetchFn({
          url,
          method: opts.method,
          ...(opts.headers ? { headers: opts.headers } : {}),
          ...(opts.body !== undefined ? { body: opts.body } : {}),
          timeoutMs,
          ...(responseType === "base64" ? { responseType } : {}),
        }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new DOMException("aborted", "AbortError")),
            timeoutMs,
          );
        }),
      ]);
      return {
        ok: true,
        status: res.status,
        bodyText: typeof res.bodyText === "string" ? res.bodyText : "",
        ...(typeof res.bodyBase64 === "string"
          ? { bodyBase64: res.bodyBase64 }
          : {}),
        truncated: Boolean(res.truncated),
      };
    } catch (err) {
      if (isAbortError(err)) {
        return { ok: false, error: "timeout — ComfyUI didn't answer in time." };
      }
      return { ok: false, error: "network — couldn't reach ComfyUI." };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  const fetchFn = deps.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: opts.method,
      ...(opts.headers ? { headers: opts.headers } : {}),
      ...(opts.body !== undefined ? { body: opts.body } : {}),
      credentials: "omit",
      signal: controller.signal,
    });
    if (responseType === "base64") {
      const bytes = new Uint8Array(await res.arrayBuffer());
      return { ok: true, status: res.status, bodyText: "", bodyBase64: bytesToBase64(bytes) };
    }
    let bodyText = "";
    try {
      bodyText = await res.text();
    } catch {
      bodyText = "";
    }
    return { ok: true, status: res.status, bodyText };
  } catch (err) {
    if (isAbortError(err)) {
      return { ok: false, error: "timeout — ComfyUI didn't answer in time." };
    }
    return { ok: false, error: "network — couldn't reach ComfyUI." };
  } finally {
    clearTimeout(timer);
  }
}

function comfyErrorDetail(bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as unknown;
    if (parsed && typeof parsed === "object") {
      const err = (parsed as { error?: unknown }).error;
      if (typeof err === "string" && err.trim()) return err.trim();
      if (err && typeof err === "object") {
        const msg = (err as { message?: unknown }).message;
        if (typeof msg === "string" && msg.trim()) return msg.trim();
      }
      const nodeErrors = (parsed as { node_errors?: unknown }).node_errors;
      if (nodeErrors && typeof nodeErrors === "object") {
        const first = Object.values(nodeErrors as Record<string, unknown>)[0];
        if (first && typeof first === "object") {
          const errs = (first as { errors?: unknown }).errors;
          if (Array.isArray(errs) && errs[0] && typeof errs[0] === "object") {
            const m = (errs[0] as { message?: unknown }).message;
            if (typeof m === "string" && m.trim()) return m.trim();
          }
        }
      }
    }
  } catch {
    // non-JSON body
  }
  return bodyText.trim().slice(0, 200);
}

type ComfyImageRef = { filename: string; subfolder?: string; type?: string };

function extractComfyImages(outputs: unknown): ComfyImageRef[] {
  if (!outputs || typeof outputs !== "object") return [];
  const out: ComfyImageRef[] = [];
  for (const value of Object.values(outputs as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const images = (value as { images?: unknown }).images;
    if (!Array.isArray(images)) continue;
    for (const item of images) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const filename =
        typeof rec.filename === "string" ? rec.filename.trim() : "";
      if (!filename) continue;
      out.push({
        filename,
        ...(typeof rec.subfolder === "string"
          ? { subfolder: rec.subfolder }
          : {}),
        ...(typeof rec.type === "string" ? { type: rec.type } : {}),
      });
    }
  }
  return out;
}

function comfyMime(filename: string): string {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  return "image/png";
}

async function resolveComfyModel(
  base: string,
  inputModel: string | undefined,
  totalTimeout: number,
  deps: GenerateComfyImageDeps,
): Promise<{ ok: true; model: string } | { ok: false; error: string }> {
  let model = (inputModel ?? "").trim();
  if (!model) {
    const listed = await comfyRequest(
      `${base}/models/checkpoints`,
      { method: "GET", timeoutMs: Math.min(totalTimeout, 30_000) },
      deps,
    );
    if (!listed.ok) return { ok: false, error: listed.error };
    if (listed.status < 200 || listed.status >= 300) {
      return {
        ok: false,
        error: `ComfyUI answered HTTP ${listed.status} while listing checkpoints.`,
      };
    }
    try {
      const arr = JSON.parse(listed.bodyText) as unknown;
      if (Array.isArray(arr)) {
        const first = arr.find(
          (x): x is string => typeof x === "string" && x.trim().length > 0,
        );
        if (first) model = first.trim();
      }
    } catch {
      // ignore bad list body
    }
    if (!model) {
      return {
        ok: false,
        error: "No ComfyUI checkpoints found — set Model to an installed checkpoint.",
      };
    }
  }
  return { ok: true, model };
}

/**
 * Generate an image through a local ComfyUI server: POST a standard
 * txt2img workflow to /prompt, poll /history/<id>, then download the
 * output via /view (binary via netFetch responseType base64).
 */
export async function generateComfyImage(
  input: GenerateComfyImageInput,
  deps: GenerateComfyImageDeps = {},
): Promise<GenerateComfyImageResult> {
  const prompt = input.prompt.trim();
  if (!prompt) return { ok: false, error: "Describe the image you want first." };
  const base = comfyBase(input.baseUrl);
  if (!/^https?:\/\//i.test(base)) {
    return { ok: false, error: "ComfyUI URL must start with http:// or https://." };
  }
  const totalTimeout = deps.timeoutMs ?? COMFYUI_GEN_TIMEOUT_MS;
  const now = deps.now ?? (() => Date.now());
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pollMs = deps.pollIntervalMs ?? COMFYUI_POLL_INTERVAL_MS;
  const startedAt = now();

  const resolved = await resolveComfyModel(
    base,
    input.model,
    totalTimeout,
    deps,
  );
  if (!resolved.ok) return resolved;
  const model = resolved.model;

  const workflow = buildComfyWorkflow({
    model,
    prompt,
    negativePrompt: input.negativePrompt,
    width: input.width ?? COMFYUI_DEFAULT_WIDTH,
    height: input.height ?? COMFYUI_DEFAULT_HEIGHT,
    seed: input.seed,
    steps: input.steps ?? 28,
    cfg: input.cfg ?? 6.5,
  });
  const apiKey = (input.apiKey ?? "").trim();
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };
  const queued = await comfyRequest(
    `${base}/prompt`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        prompt: workflow,
        client_id: `crewai-${now()}-${Math.floor(Math.random() * 1_000_000)}`,
      }),
      timeoutMs: Math.min(totalTimeout, 30_000),
    },
    deps,
  );
  if (!queued.ok) return { ok: false, error: queued.error };
  if (queued.status < 200 || queued.status >= 300) {
    const detail = comfyErrorDetail(queued.bodyText);
    return {
      ok: false,
      error: `ComfyUI rejected the workflow${
        detail ? `: ${detail}` : ""
      } (HTTP ${queued.status}).`,
    };
  }
  let promptId = "";
  try {
    const parsed = JSON.parse(queued.bodyText) as { prompt_id?: unknown };
    if (typeof parsed.prompt_id === "string") promptId = parsed.prompt_id.trim();
  } catch {
    // handled below
  }
  if (!promptId) {
    const detail = comfyErrorDetail(queued.bodyText);
    return {
      ok: false,
      error: `ComfyUI didn't return a prompt id${
        detail ? `: ${detail}` : " — check the checkpoint/workflow."
      }`,
    };
  }

  for (;;) {
    const elapsed = now() - startedAt;
    const remaining = totalTimeout - elapsed;
    if (remaining <= 0) {
      return {
        ok: false,
        error: "timeout — ComfyUI didn't finish the image in time.",
      };
    }
    const poll = await comfyRequest(
      `${base}/history/${encodeURIComponent(promptId)}`,
      { method: "GET", timeoutMs: Math.min(remaining, 30_000) },
      deps,
    );
    if (!poll.ok) return { ok: false, error: poll.error };
    if (poll.status >= 200 && poll.status < 300 && poll.bodyText.trim()) {
      let entry:
        | {
            outputs?: unknown;
            status?: { status_str?: unknown; completed?: unknown };
          }
        | undefined;
      try {
        const parsed = JSON.parse(poll.bodyText) as Record<string, unknown>;
        if (parsed && typeof parsed === "object") {
          entry = parsed[promptId] as typeof entry;
        }
      } catch {
        // keep polling
      }
      if (entry) {
        const statusStr = entry.status?.status_str;
        if (statusStr === "error") {
          return {
            ok: false,
            error:
              "ComfyUI failed to generate the image — check its console for the workflow error.",
          };
        }
        const images = extractComfyImages(entry.outputs);
        if (images.length > 0) {
          const img = images[0];
          const params = new URLSearchParams({
            filename: img.filename,
            subfolder: img.subfolder ?? "",
            type: img.type ?? "output",
          });
          const view = await comfyRequest(
            `${base}/view?${params.toString()}`,
            {
              method: "GET",
              timeoutMs: Math.min(
                Math.max(totalTimeout - (now() - startedAt), 1000),
                60_000,
              ),
              responseType: "base64",
            },
            deps,
          );
          if (!view.ok) return { ok: false, error: view.error };
          if (view.truncated) {
            return {
              ok: false,
              error: "ComfyUI's image response was too large to load.",
            };
          }
          if (view.status < 200 || view.status >= 300 || !view.bodyBase64) {
            return {
              ok: false,
              error: `ComfyUI couldn't return the image (HTTP ${view.status}).`,
            };
          }
          return {
            ok: true,
            dataUrl: `data:${comfyMime(img.filename)};base64,${view.bodyBase64}`,
            model,
          };
        }
        if (statusStr === "success" || entry.status?.completed === true) {
          return {
            ok: false,
            error:
              "ComfyUI finished without returning an image — check the SaveImage node.",
          };
        }
      }
    }
    await sleep(pollMs);
  }
}


// ---------------------------------------------------------------------------
// ComfyUI model preload / warm-up
// ---------------------------------------------------------------------------

export const COMFYUI_WARM_TIMEOUT_MS = 180_000;
export const COMFYUI_PROBE_TIMEOUT_MS = 5_000;

/**
 * Cheap reachability probe (`GET /system_stats`) for local ComfyUI before
 * evicting another local backend. No workflow is queued and no model load
 * happens. `deps` can inject fetch for tests.
 */
export async function probeComfyServer(
  input: { baseUrl: string; apiKey?: string; timeoutMs?: number },
  deps: GenerateComfyImageDeps = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  const base = comfyBase(input.baseUrl);
  if (!/^https?:\/\//i.test(base)) {
    return { ok: false, error: "ComfyUI URL must start with http:// or https://." };
  }
  const apiKey = (input.apiKey ?? "").trim();
  const res = await comfyRequest(
    `${base}/system_stats`,
    {
      method: "GET",
      ...(apiKey ? { headers: { Authorization: `Bearer ${apiKey}` } } : {}),
      timeoutMs: input.timeoutMs ?? COMFYUI_PROBE_TIMEOUT_MS,
    },
    deps,
  );
  if (!res.ok) return { ok: false, error: res.error };
  if (res.status < 200 || res.status >= 300) {
    return { ok: false, error: `ComfyUI answered HTTP ${res.status}.` };
  }
  return { ok: true };
}

export type WarmComfyModelInput = {
  baseUrl: string;
  model?: string;
  apiKey?: string;
};

export type WarmComfyModelResult =
  | { ok: true; model: string }
  | { ok: false; error: string };

/**
 * Force ComfyUI to load the checkpoint into its cache with a tiny 64×64,
 * 1-step warm-up workflow. Subsequent prompts reuse the loaded model
 * instead of paying the cold load time. Installed/available keep alive
 * for as long as ComfyUI keeps the cached model (its default behavior).
 */
export async function warmComfyModel(
  input: WarmComfyModelInput,
  deps: GenerateComfyImageDeps = {},
): Promise<WarmComfyModelResult> {
  const base = comfyBase(input.baseUrl);
  if (!/^https?:\/\//i.test(base)) {
    return { ok: false, error: "ComfyUI URL must start with http:// or https://." };
  }
  const totalTimeout = deps.timeoutMs ?? COMFYUI_WARM_TIMEOUT_MS;
  const now = deps.now ?? (() => Date.now());
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pollMs = deps.pollIntervalMs ?? COMFYUI_POLL_INTERVAL_MS;
  const startedAt = now();
  const resolved = await resolveComfyModel(
    base,
    input.model,
    totalTimeout,
    deps,
  );
  if (!resolved.ok) return resolved;
  const model = resolved.model;
  const apiKey = (input.apiKey ?? "").trim();
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };
  const workflow = {
    "1": {
      class_type: "CheckpointLoaderSimple",
      inputs: { ckpt_name: model },
    },
    "2": {
      class_type: "CLIPTextEncode",
      inputs: { text: "warmup", clip: ["1", 1] },
    },
    "3": {
      class_type: "EmptyLatentImage",
      inputs: { width: 64, height: 64, batch_size: 1 },
    },
    "4": {
      class_type: "KSampler",
      inputs: {
        seed: 1,
        steps: 1,
        cfg: 1,
        sampler_name: "euler",
        scheduler: "normal",
        denoise: 1,
        model: ["1", 0],
        positive: ["2", 0],
        negative: ["2", 0],
        latent_image: ["3", 0],
      },
    },
    "5": {
      class_type: "VAEDecode",
      inputs: { samples: ["4", 0], vae: ["1", 2] },
    },
    "6": {
      class_type: "SaveImage",
      inputs: { filename_prefix: "CrewWarm", images: ["5", 0] },
    },
  };
  const queued = await comfyRequest(
    `${base}/prompt`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        prompt: workflow,
        client_id: `crewai-warm-${now()}-${Math.floor(Math.random() * 1_000_000)}`,
      }),
      timeoutMs: Math.min(totalTimeout, 30_000),
    },
    deps,
  );
  if (!queued.ok) return { ok: false, error: queued.error };
  if (queued.status < 200 || queued.status >= 300) {
    const detail = comfyErrorDetail(queued.bodyText);
    return {
      ok: false,
      error: `ComfyUI rejected the warm-up${
        detail ? `: ${detail}` : ""
      } (HTTP ${queued.status}).`,
    };
  }
  let promptId = "";
  try {
    const parsed = JSON.parse(queued.bodyText) as { prompt_id?: unknown };
    if (typeof parsed.prompt_id === "string") promptId = parsed.prompt_id.trim();
  } catch {
    // handled below
  }
  if (!promptId) {
    return { ok: false, error: "ComfyUI didn't return a prompt id for warm-up." };
  }
  for (;;) {
    const elapsed = now() - startedAt;
    const remaining = totalTimeout - elapsed;
    if (remaining <= 0) {
      return {
        ok: false,
        error: "timeout — ComfyUI didn't finish loading the model in time.",
      };
    }
    const poll = await comfyRequest(
      `${base}/history/${encodeURIComponent(promptId)}`,
      { method: "GET", timeoutMs: Math.min(remaining, 30_000) },
      deps,
    );
    if (!poll.ok) return { ok: false, error: poll.error };
    if (poll.status >= 200 && poll.status < 300 && poll.bodyText.trim()) {
      let entry:
        | { status?: { status_str?: unknown; completed?: unknown } }
        | undefined;
      try {
        const parsed = JSON.parse(poll.bodyText) as Record<string, unknown>;
        if (parsed && typeof parsed === "object") {
          entry = parsed[promptId] as typeof entry;
        }
      } catch {
        // keep polling
      }
      if (entry) {
        if (entry.status?.status_str === "error") {
          return {
            ok: false,
            error:
              "ComfyUI failed to load the model — check its console for the workflow error.",
          };
        }
        if (
          entry.status?.status_str === "success" ||
          entry.status?.completed === true
        ) {
          return { ok: true, model };
        }
      }
    }
    await sleep(pollMs);
  }
}
