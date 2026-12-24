import { describe, expect, it, vi } from "vitest";
import {
  classifyPictureFailure,
  orderPictureBots,
  runPictureRouter,
  type PictureAttempt,
  type PictureBot,
  type PictureCostKind,
} from "./pictureRouter";

const COMFY = "comfyui-image";
const GEMINI = "gemini-image";
const CF = "cloudflare-image";

function bot(id: string, costKind: PictureCostKind, templateId = GEMINI): PictureBot {
  return { connectionId: id, templateId, handle: `${id}-img`, model: "m", costKind };
}
const comfy = (id = "local") => bot(id, "free", COMFY);
const fail = (failure: "unreachable" | "quota" | "refused" | "unclear"): PictureAttempt => ({
  ok: false,
  error: "secret sk-123 https://example.test",
  failure,
});

type Deps = Parameters<typeof runPictureRouter>[0];
function deps(bots: PictureBot[], over: Partial<Deps> = {}): Deps {
  return {
    bots,
    isReachable: vi.fn(async () => true),
    askConsent: vi.fn(async () => true),
    attempt: vi.fn(async (): Promise<PictureAttempt> => ({ ok: true })),
    isCancelled: () => false,
    ...over,
  };
}
const ids = (fn: Deps["attempt"]) => vi.mocked(fn).mock.calls.map(([b]) => b.connectionId);

// Error texts taken from imageGen.ts and useChatImageGen.ts.
describe("classifyPictureFailure", () => {
  it.each([
    [GEMINI, "rate limited (HTTP 429) — try again shortly.", "quota"],
    [CF, "rate limited (HTTP 429) — try again shortly.", "quota"],
    [CF, "Cloudflare rejected the request: you have used up your daily free allocation of 10,000 neurons (code 4006)", "quota"],
    [GEMINI, "Gemini rejected the request (HTTP 400) — try a different prompt or model.", "refused"],
    [GEMINI, "auth rejected (HTTP 401) — check the API key.", "refused"],
    [CF, "auth rejected (HTTP 403) — check the API token.", "refused"],
    [CF, "auth rejected or bad request (HTTP 400) — check API token/account id and the image model name.", "refused"],
    [GEMINI, "model not found (HTTP 404) — check the image model name.", "refused"],
    [CF, "Cloudflare rejected the request: prompt was flagged (code 3030)", "refused"],
    [GEMINI, "No API key saved for this image connection.", "refused"],
    [GEMINI, "That image connection has no API key saved — edit it in Settings → Connections.", "refused"],
    [GEMINI, "This image connection provider isn't supported in chat yet.", "refused"],
    [COMFY, "ComfyUI rejected the workflow: Value not in list (HTTP 400).", "refused"],
    [COMFY, "ComfyUI failed to generate the image — check its console for the workflow error.", "refused"],
    [COMFY, "ComfyUI finished without returning an image — check the SaveImage node.", "refused"],
    [COMFY, "No ComfyUI checkpoints found — set Model to an installed checkpoint.", "refused"],
    [COMFY, "ComfyUI answered HTTP 500 while listing checkpoints.", "refused"],
    [COMFY, "ComfyUI URL must start with http:// or https://.", "unreachable"],
    [COMFY, "ComfyUI answered HTTP 502.", "unreachable"],
    [GEMINI, "timeout — Gemini didn't answer in time.", "unclear"],
    [CF, "network — couldn't reach Cloudflare.", "unclear"],
    [COMFY, "network — couldn't reach ComfyUI.", "unclear"],
    [COMFY, "timeout — ComfyUI didn't finish the image in time.", "unclear"],
    [COMFY, "ComfyUI rejected the workflow (HTTP 500).", "unclear"],
    [COMFY, "ComfyUI didn't return a prompt id — check the checkpoint/workflow.", "unclear"],
    [COMFY, "ComfyUI couldn't return the image (HTTP 404).", "unclear"],
    [GEMINI, "Gemini answered HTTP 503.", "unclear"],
    [CF, "Cloudflare answered HTTP 500.", "unclear"],
    [GEMINI, "Gemini answered with text instead of an image: rate limited (HTTP 429)", "unclear"],
    [GEMINI, "Gemini returned no image — try another prompt or model.", "unclear"],
    [CF, "Cloudflare returned no image — try another prompt or model.", "unclear"],
    [CF, "bad response — couldn't read Cloudflare's reply.", "unclear"],
    [GEMINI, "Gemini's image response was too large to load.", "unclear"],
    [GEMINI, "Couldn't prepare the generated image for chat.", "unclear"],
    [GEMINI, "", "unclear"],
    ["something-else", "rate limited (HTTP 429) — try again shortly.", "unclear"],
    ["constructor", "boom", "unclear"],
  ])("%s: %s -> %s", (templateId, error, expected) => {
    expect(classifyPictureFailure(templateId, error)).toBe(expected);
  });
});

describe("orderPictureBots", () => {
  it("orders by group, stable, without mutating", () => {
    const input = Object.freeze([
      bot("u", "unknown"),
      bot("p", "paid"),
      bot("f1", "free"),
      bot("d", "daily"),
      bot("c1", "unknown", COMFY),
      bot("f2", "free"),
      comfy("c2"),
    ]);
    const out = orderPictureBots(input);
    expect(out.map((b) => b.connectionId)).toEqual(["c1", "c2", "d", "f1", "f2", "p", "u"]);
    expect(input[0].connectionId).toBe("u");
    expect(out).not.toBe(input);
  });
});

describe("runPictureRouter", () => {
  it("says none when there is no bot", async () => {
    const res = await runPictureRouter(deps([]));
    expect(res).toMatchObject({ ok: false, reason: "none" });
    expect(!res.ok && res.message).toContain("Settings → Connections");
  });

  it("uses the best bot and stops there", async () => {
    const d = deps([bot("d", "daily"), comfy()]);
    expect(await runPictureRouter(d)).toEqual({ ok: true, bot: comfy() });
    expect(ids(d.attempt)).toEqual(["local"]);
  });

  it("checks reachability for ComfyUI only and skips it when down or throwing", async () => {
    for (const isReachable of [
      vi.fn(async () => false),
      vi.fn(async (): Promise<boolean> => {
        throw new Error("x");
      }),
    ]) {
      const d = deps([comfy(), bot("d", "daily")], { isReachable });
      expect(await runPictureRouter(d)).toMatchObject({ ok: true });
      expect(ids(d.attempt)).toEqual(["d"]);
      expect(isReachable).toHaveBeenCalledTimes(1);
    }
  });

  it("asks before every paid or unknown bot only", async () => {
    const d = deps([bot("d", "daily"), bot("f", "free"), bot("p", "paid"), bot("u", "unknown")], {
      attempt: vi.fn(async () => fail("quota")),
    });
    expect(await runPictureRouter(d)).toMatchObject({ reason: "failed" });
    expect(vi.mocked(d.askConsent).mock.calls.map(([b]) => b.connectionId)).toEqual(["p", "u"]);
    expect(ids(d.attempt)).toEqual(["d", "f", "p", "u"]);
  });

  it("ends as declined on no or a throwing question", async () => {
    for (const askConsent of [
      vi.fn(async () => false),
      vi.fn(async (): Promise<boolean> => {
        throw new Error("x");
      }),
    ]) {
      const d = deps([bot("p", "paid"), bot("u", "unknown")], { askConsent });
      expect(await runPictureRouter(d)).toMatchObject({ ok: false, reason: "declined" });
      expect(askConsent).toHaveBeenCalledTimes(1);
      expect(d.attempt).not.toHaveBeenCalled();
    }
  });

  it.each(["unreachable", "quota", "refused"] as const)("goes on after %s", async (kind) => {
    const attempt = vi.fn(async (): Promise<PictureAttempt> => ({ ok: true }));
    attempt.mockResolvedValueOnce(fail(kind));
    const d = deps([comfy(), bot("d", "daily")], { attempt });
    expect(await runPictureRouter(d)).toMatchObject({ ok: true, bot: { connectionId: "d" } });
  });

  it.each([comfy("a"), bot("a", "daily"), bot("a", "paid"), bot("a", "unknown")])(
    "stops after unclear on $costKind $templateId",
    async (first) => {
      for (const attempt of [
        vi.fn(async () => fail("unclear")),
        vi.fn(async (): Promise<PictureAttempt> => {
          throw new Error("sk-123");
        }),
      ]) {
        const d = deps([first, bot("z", "unknown")], { attempt });
        const res = await runPictureRouter(d);
        expect(res).toMatchObject({ ok: false, reason: "unclear" });
        expect(!res.ok && res.message).not.toMatch(/sk-123|http/);
        expect(attempt).toHaveBeenCalledTimes(1);
      }
    },
  );

  it("goes on after unclear on a free cloud bot", async () => {
    const attempt = vi.fn(async (): Promise<PictureAttempt> => ({ ok: true }));
    attempt.mockResolvedValueOnce(fail("unclear"));
    const d = deps([bot("f", "free"), bot("p", "paid")], { attempt });
    expect(await runPictureRouter(d)).toMatchObject({ ok: true, bot: { connectionId: "p" } });
  });

  it("never tries the same bot twice", async () => {
    const d = deps([bot("d", "daily"), bot("d", "daily")], {
      attempt: vi.fn(async () => fail("refused")),
    });
    await runPictureRouter(d);
    expect(d.attempt).toHaveBeenCalledTimes(1);
  });

  it("runs one attempt at a time", async () => {
    let running = 0;
    let peak = 0;
    const attempt = vi.fn(async () => {
      peak = Math.max(peak, ++running);
      await Promise.resolve();
      running--;
      return fail("quota");
    });
    await runPictureRouter(deps([bot("a", "daily"), bot("b", "daily")], { attempt }));
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(peak).toBe(1);
  });

  it("does nothing when already cancelled", async () => {
    const d = deps([comfy()], { isCancelled: () => true });
    expect(await runPictureRouter(d)).toMatchObject({ reason: "cancelled" });
    expect(d.isReachable).not.toHaveBeenCalled();
    expect(d.attempt).not.toHaveBeenCalled();
  });

  it.each(["isReachable", "askConsent", "attempt"] as const)(
    "stops when cancelled during %s",
    async (step) => {
      let cancelled = false;
      const cancelling = <T,>(value: T) =>
        vi.fn(async () => {
          cancelled = true;
          return value;
        });
      const first = step === "askConsent" ? bot("p", "paid") : comfy();
      const d = deps([first, bot("z", "unknown")], {
        isCancelled: () => cancelled,
        ...(step === "attempt"
          ? { attempt: cancelling<PictureAttempt>(fail("quota")) }
          : { [step]: cancelling(true) }),
      });
      expect(await runPictureRouter(d)).toMatchObject({ reason: "cancelled" });
      expect(d.attempt).toHaveBeenCalledTimes(step === "attempt" ? 1 : 0);
    },
  );
});
