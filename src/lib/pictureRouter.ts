/**
 * The rules behind `@img <prompt>`: pick a picture bot without any AI.
 * Pure — every outside action is injected.
 */

export type PictureCostKind = "free" | "daily" | "paid" | "unknown";

export type PictureBot = {
  connectionId: string;
  templateId: string;
  handle: string;
  model: string;
  costKind: PictureCostKind;
};

type PictureFailure = "unreachable" | "quota" | "refused" | "unclear";

export type PictureAttempt =
  | { ok: true }
  | { ok: false; error: string; failure: PictureFailure };

type Rule = readonly [RegExp, PictureFailure];

const COMFY_TEMPLATE = "comfyui-image";

// Anchored on purpose: provider text quoted inside an error must not match.
const SHARED_RULES: readonly Rule[] = [
  [/^(No API key saved|That image connection has no API key)/, "refused"],
  [/^This image connection provider isn't supported/, "refused"],
];

const CLOUD_RULES: readonly Rule[] = [
  ...SHARED_RULES,
  [/^rate limited \(HTTP 429\)/, "quota"],
  [/^auth rejected( or bad request)? \(HTTP (400|401|403)\)/, "refused"],
  [/^model not found \(HTTP 404\)/, "refused"],
];

// "network" and "timeout" errors are left out: the request may have been sent.
const RULES: ReadonlyMap<string, readonly Rule[]> = new Map([
  [
    "gemini-image",
    [...CLOUD_RULES, [/^Gemini rejected the request \(HTTP 400\)/, "refused"]],
  ],
  [
    "cloudflare-image",
    [
      ...CLOUD_RULES,
      [/^Cloudflare rejected the request: .*(neurons|quota|daily free allocation)/is, "quota"],
      [/^Cloudflare rejected the request: /, "refused"],
    ],
  ],
  [
    COMFY_TEMPLATE,
    [
      ...SHARED_RULES,
      [/^ComfyUI URL must start with/, "unreachable"],
      // Only the quick check words it this way, with nothing after the status.
      [/^ComfyUI answered HTTP \d+\.$/, "unreachable"],
      [/^ComfyUI answered HTTP \d+ while listing checkpoints/, "refused"],
      [/^No ComfyUI checkpoints found/, "refused"],
      [/^ComfyUI rejected the workflow.*\(HTTP 4\d\d\)\.$/s, "refused"],
      [/^ComfyUI failed to generate the image/, "refused"],
      [/^ComfyUI finished without returning an image/, "refused"],
    ],
  ],
]);

export function classifyPictureFailure(templateId: string, error: string): PictureFailure {
  const rule = RULES.get(templateId)?.find(([pattern]) => pattern.test(error));
  return rule ? rule[1] : "unclear";
}

const COST_RANK: Record<PictureCostKind, number> = { daily: 1, free: 2, paid: 3, unknown: 4 };

const rank = (bot: PictureBot): number =>
  bot.templateId === COMFY_TEMPLATE ? 0 : COST_RANK[bot.costKind];

export function orderPictureBots(bots: readonly PictureBot[]): PictureBot[] {
  return [...bots].sort((a, b) => rank(a) - rank(b));
}

type StopReason = "none" | "cancelled" | "declined" | "unclear" | "failed";

const MESSAGES: Record<StopReason, string> = {
  none: "No picture bot is set up. Add a picture connection in Settings → Connections.",
  cancelled: "The picture was cancelled.",
  declined: "No picture was made, because the bot that may cost money was not approved.",
  unclear:
    "It is not clear whether the picture was made, so no other bot was tried. It may still arrive or have been charged.",
  failed: "No picture bot could make the picture. Check them in Settings → Connections.",
};

type RouterResult =
  | { ok: true; bot: PictureBot }
  | { ok: false; reason: StopReason; message: string };

const stop = (reason: StopReason): RouterResult => ({
  ok: false,
  reason,
  message: MESSAGES[reason],
});

type RouterDeps = {
  bots: readonly PictureBot[];
  isReachable: (bot: PictureBot) => Promise<boolean>;
  askConsent: (bot: PictureBot) => Promise<boolean>;
  attempt: (bot: PictureBot) => Promise<PictureAttempt>;
  isCancelled: () => boolean;
};

/** Await `run`, giving `fallback` if it throws. */
async function guarded<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch {
    return fallback;
  }
}

const UNCLEAR_ATTEMPT: PictureAttempt = { ok: false, error: "", failure: "unclear" };

export async function runPictureRouter({
  bots,
  isReachable,
  askConsent,
  attempt,
  isCancelled,
}: RouterDeps): Promise<RouterResult> {
  if (isCancelled()) return stop("cancelled");
  if (bots.length === 0) return stop("none");
  const unique = new Map(bots.map((b) => [JSON.stringify([b.connectionId, b.model]), b]));

  for (const bot of orderPictureBots([...unique.values()])) {
    const isComfy = bot.templateId === COMFY_TEMPLATE;
    if (isComfy) {
      if (isCancelled()) return stop("cancelled");
      const reachable = await guarded(() => isReachable(bot), false);
      if (isCancelled()) return stop("cancelled");
      if (!reachable) continue;
    }
    if (bot.costKind === "paid" || bot.costKind === "unknown") {
      if (isCancelled()) return stop("cancelled");
      const approved = await guarded(() => askConsent(bot), false);
      if (isCancelled()) return stop("cancelled");
      if (approved !== true) return stop("declined");
    }
    if (isCancelled()) return stop("cancelled");
    const result = await guarded(() => attempt(bot), UNCLEAR_ATTEMPT);
    if (isCancelled()) return stop("cancelled");
    if (result.ok) return { ok: true, bot };
    if (result.failure === "unclear" && (isComfy || bot.costKind !== "free")) {
      return stop("unclear");
    }
  }
  return stop("failed");
}
