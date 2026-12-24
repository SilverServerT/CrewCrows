import { describe, expect, it, vi } from "vitest";
import { createJobQueue } from "./agentJobLimits";
import { agentHandleFor } from "./agentHandles";
import { LOCAL_LINEAGE, followUpLineage } from "./agentJobAuth";
import { createAgentWork } from "./agentWork";
import type { ConnectionEntry } from "./connections";
import { parseImageMention, startImageMention } from "./imageMention";
import { pictureTwin } from "./pictureBots";
import { classifyPictureFailure } from "./pictureRouter";

const image = (id: string, templateId: string, extra = {}): ConnectionEntry => ({
  id,
  name: id,
  kind: "image",
  url: "http://127.0.0.1:1/",
  templateId,
  enabled: true,
  ...extra,
});
const comfy = image("comfy", "comfyui-image");
const flux = image("flux", "cloudflare-image");
const gem = image("gem", "gemini-image");
const gem2 = image("gem2", "gemini-image");
const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => {
  for (let i = 0; i < 10; i += 1) await tick();
};

function rig(
  bots: ConnectionEntry[],
  errors: Record<string, string> = {},
  opts: { reachable?: boolean; consent?: boolean } = {},
) {
  const order: string[] = [];
  const notices: string[] = [];
  const consent = vi.fn(async () => opts.consent ?? true);
  const work = createAgentWork();
  const queue = createJobQueue();
  const run = (line = "@img a crow", lineage = LOCAL_LINEAGE) =>
    startImageMention(lineage, parseImageMention(line, bots, "Me"), {
      selfName: "Me",
      channelId: "general",
      usable: () => bots,
      handleOf: (c) => agentHandleFor(c, bots),
      reachable: async () => opts.reachable ?? true,
      consent,
      generate: async (_p, id) => {
        order.push(id);
        return errors[id] ? { ok: false, error: errors[id] } : { ok: true };
      },
      queueFor: () => queue,
      setModel: () => {},
      work,
      notice: (n) => notices.push(n),
    });
  return { run, order, notices, consent, work };
}

describe("@img", () => {
  it("uses ComfyUI, then Cloudflare, then paid ones, asking first", async () => {
    const r = rig([gem, flux, comfy], {
      comfy: "ComfyUI failed to generate the image — check its console for the workflow error.",
      flux: "rate limited (HTTP 429) — try again shortly.",
    });
    expect(r.run()).toBe(true);
    await flush();
    expect(r.order).toEqual(["comfy", "flux", "gem"]);
    expect(r.consent).toHaveBeenCalledTimes(1);
    expect(r.notices).toEqual([]);
    expect(r.work.snapshot().running).toBeNull();
  });

  it("skips a ComfyUI that does not answer", async () => {
    const r = rig([comfy, flux], {}, { reachable: false });
    r.run();
    await flush();
    expect(r.order).toEqual(["flux"]);
  });

  it("stops after an unclear failure instead of paying twice", async () => {
    const r = rig([gem, gem2], { gem: "timeout — Gemini didn't answer in time." });
    r.run();
    await flush();
    expect(r.order).toEqual(["gem"]);
    expect(r.notices[0]).toMatch(/not clear/);
  });

  it("makes nothing without a yes", async () => {
    const r = rig([gem], {}, { consent: false });
    r.run();
    await flush();
    expect(r.order).toEqual([]);
  });

  it("says how to add one when there is none", async () => {
    const r = rig([]);
    r.run();
    await flush();
    expect(r.notices[0]).toMatch(/Settings → Connections/);
  });

  it("is only for a typed message", async () => {
    const r = rig([comfy]);
    r.run("@img a crow", followUpLineage(LOCAL_LINEAGE) as typeof LOCAL_LINEAGE);
    await flush();
    expect(r.order).toEqual([]);
  });

  it("yields to a short name the owner chose", () => {
    const own = image("own", "comfyui-image", { agentHandle: "img" });
    expect(parseImageMention("@img a crow", [flux, own], "Me")).toMatchObject({
      kind: "picture",
      conn: { id: "own" },
    });
    expect(agentHandleFor(image("img", "comfyui-image"), [image("img", "comfyui-image")])).not.toBe("img");
  });

  it("reads the failures of a text connection's picture bot", () => {
    for (const conn of [
      {
        ...gem,
        kind: "llm" as const,
        templateId: "gemini",
        url: "https://generativelanguage.googleapis.com/v1beta/openai",
        imageModel: "gemini-3.1-flash-image",
      },
      {
        ...flux,
        kind: "llm" as const,
        templateId: "cloudflare-ai",
        url: "https://api.cloudflare.com/client/v4/accounts/abc",
        imageModel: "@cf/black-forest-labs/flux-1-schnell",
      },
    ]) {
      const twin = pictureTwin(conn);
      expect(
        classifyPictureFailure(twin?.templateId ?? "", "rate limited (HTTP 429) — try again shortly."),
      ).toBe("quota");
    }
  });
});
