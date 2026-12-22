/**
 * Chat model picker helpers: pick a few relevant installed models
 * (favorites, current, text, image/vision) and render a numbered
 * in-chat menu; parse 1-4 / x replies. Pure + deterministic.
 */

export const MODEL_PICKER_TTL_MS = 2 * 60_000;
export const MODEL_PICKER_MAX = 4;

export type ModelPickerTag = "fav" | "txt" | "img" | "current";

export type ModelPickerOption = {
  model: string;
  tags: ModelPickerTag[];
};

export type PickerModelInfo = {
  id: string;
  capabilities?: string[];
};

const IMAGE_NAME_RE =
  /(?:llava|bakllava|moondream|minicpm-v|vision|image|flux|sdxl|stable-diffusion|diffusion|qwen.*vl|llama.*vision)/i;
const EMBEDDING_NAME_RE = /(?:embed|bge|e5-|mxbai)/i;

function isEmbeddingModel(id: string, caps: string[]): boolean {
  if (caps.includes("embedding")) return true;
  return caps.length === 0 && EMBEDDING_NAME_RE.test(id);
}

function tagsFor(
  id: string,
  caps: string[],
  favorite: boolean,
  isCurrent: boolean,
): ModelPickerTag[] {
  const lowerCaps = caps.map((c) => c.toLowerCase());
  const isImg =
    lowerCaps.includes("vision") ||
    IMAGE_NAME_RE.test(id) ||
    (lowerCaps.length === 0 && false);
  const hasText =
    lowerCaps.length === 0
      ? !IMAGE_NAME_RE.test(id) || lowerCaps.includes("completion")
      : lowerCaps.includes("completion") ||
        lowerCaps.includes("chat") ||
        lowerCaps.includes("tools") ||
        lowerCaps.includes("thinking");
  const tags: ModelPickerTag[] = [];
  if (favorite) tags.push("fav");
  if (hasText || !isImg) tags.push("txt");
  if (isImg) tags.push("img");
  if (isCurrent) tags.push("current");
  if (tags.length === 0 || (tags.length === 1 && isCurrent)) tags.push("txt");
  return tags;
}

/**
 * Pick up to `max` relevant models: favorites first, then the current
 * model, then at least one plain-text and one image/vision model if
 * available, then fill with the remaining text/image models. Embedding-
 * only models are hidden unless nothing else exists.
 */
export function pickRelevantModels(
  models: PickerModelInfo[],
  favorites: string[],
  current: string,
  max: number = MODEL_PICKER_MAX,
): ModelPickerOption[] {
  const infos: Array<{
    id: string;
    caps: string[];
    img: boolean;
    text: boolean;
    embedding: boolean;
  }> = [];
  const seen = new Set<string>();
  for (const raw of models ?? []) {
    const id = typeof raw?.id === "string" ? raw.id.trim() : "";
    if (!id) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const caps = Array.isArray(raw.capabilities)
      ? raw.capabilities
          .filter((c): c is string => typeof c === "string")
          .map((c) => c.trim().toLowerCase())
      : [];
    const tags = tagsFor(id, caps, false, false);
    const embedding = isEmbeddingModel(id, caps);
    infos.push({
      id,
      caps,
      img: tags.includes("img"),
      text: tags.includes("txt"),
      embedding,
    });
  }
  if (infos.length === 0) return [];
  const nonEmbedding = infos.filter((i) => !i.embedding);
  const pool = nonEmbedding.length > 0 ? nonEmbedding : infos;
  const byLower = new Map(pool.map((i) => [i.id.toLowerCase(), i]));
  const chosen: typeof pool = [];
  const add = (info: (typeof pool)[number] | undefined) => {
    if (!info || chosen.length >= max) return;
    if (chosen.some((c) => c.id.toLowerCase() === info.id.toLowerCase())) return;
    chosen.push(info);
  };

  for (const fav of favorites ?? []) {
    add(byLower.get(String(fav).trim().toLowerCase()));
  }
  const currentInfo = byLower.get((current ?? "").trim().toLowerCase());
  add(currentInfo);
  if (chosen.length >= max && currentInfo && !chosen.includes(currentInfo)) {
    chosen[chosen.length - 1] = currentInfo;
  }
  const plainText = pool.filter((i) => i.text && !i.img);
  const imageCapable = pool.filter((i) => i.img);
  const textCapable = pool.filter((i) => i.text);
  if (!chosen.some((c) => c.text && !c.img)) add(plainText[0]);
  if (!chosen.some((c) => c.img)) add(imageCapable[0]);
  for (const info of [...plainText, ...textCapable, ...imageCapable, ...pool]) {
    add(info);
  }

  const favSet = new Set(
    (favorites ?? []).map((f) => String(f).trim().toLowerCase()),
  );
  const curLower = (current ?? "").trim().toLowerCase();
  return chosen.map((info) => ({
    model: info.id,
    tags: tagsFor(
      info.id,
      info.caps,
      favSet.has(info.id.toLowerCase()),
      curLower === info.id.toLowerCase(),
    ),
  }));
}

export function formatModelPickerPrompt(
  connectionName: string,
  options: ModelPickerOption[],
): string {
  const range = options.length > 1 ? `1-${options.length}` : "1";
  const lines = [
    `Pick a model for ${connectionName} — reply ${range} or x to cancel:`,
  ];
  options.forEach((opt, i) => {
    lines.push(`${i + 1}. ${opt.model} [${opt.tags.join(" · ")}]`);
  });
  return lines.join("\n");
}

export type ModelPickerReply =
  | { kind: "pick"; index: number }
  | { kind: "cancel" };

export function parseModelPickerReply(text: string): ModelPickerReply | null {
  const t = (text ?? "").trim().toLowerCase();
  if (!t) return null;
  if (t === "x" || t === "cancel") return { kind: "cancel" };
  const m = t.match(/^([1-9]\d*)[.)]?$/);
  if (!m) return null;
  return { kind: "pick", index: Number(m[1]) };
}
