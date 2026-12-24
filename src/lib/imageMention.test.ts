import { describe, expect, it, vi } from "vitest";
import { createJobQueue } from "./agentJobLimits";
import {
  followUpLineage,
  LOCAL_LINEAGE,
  resolveAgentJobConnection,
  type AgentJobLineage,
} from "./agentJobAuth";
import { agentHandleFor } from "./agentHandles";
import { createAgentWork } from "./agentWork";
import type { ConnectionEntry } from "./connections";
import { parseImageMention, startImageMention } from "./imageMention";
import { sharedConnectionsForCrew } from "./sharedAgents";

const pix: ConnectionEntry = {
  id: "img",
  name: "Gemini Free (image)",
  kind: "image",
  url: "http://127.0.0.1:1/",
  templateId: "gemini-image",
  enabled: true,
  shared: true,
};
const text: ConnectionEntry = {
  id: "llm",
  name: "Gemini Free (text)",
  kind: "llm",
  url: "http://127.0.0.1:1/",
  enabled: true,
};
const all = [text, pix];

const parse = (line: string, extra: string[] = []) =>
  parseImageMention(line, all, "Me", extra);

describe("parseImageMention", () => {
  it("takes the prompt after a leading mention", () => {
    expect(parse("@gemini-free-img a crow on a branch")).toMatchObject({
      kind: "picture",
      handle: "gemini-free-img",
      prompt: "a crow on a branch",
    });
    expect(parse("@Gemini Free (image), a crow")).toMatchObject({ prompt: "a crow" });
    expect(parse("@gemini-free-img@Me a crow")).toMatchObject({ prompt: "a crow" });
  });

  it("asks for a prompt when there is none", () => {
    expect(parse("@gemini-free-img  ")).toMatchObject({ kind: "hint" });
  });

  it("makes nothing for a mention in the middle, but says how", () => {
    expect(parse("is @gemini-free-img any good?")).toMatchObject({ kind: "elsewhere" });
  });

  it("is not triggered by @crows, text bots, other owners or longer names", () => {
    expect(parse("@crows draw a crow")).toBeNull();
    expect(parse("@gemini-free a crow")).toBeNull();
    expect(parse("@gemini-free-img@Bob a crow")).toBeNull();
    expect(parse("@gemini-free-img-2 a crow")).toBeNull();
    expect(
      parse("@Gemini Free (image) helper hi", ["Gemini Free (image) helper"]),
    ).toBeNull();
  });
});

describe("who may start a picture", () => {
  const rig = () => {
    const work = createAgentWork();
    const queue = createJobQueue();
    const notices: string[] = [];
    const calls: Array<{ prompt: string; id: string; signal: AbortSignal }> = [];
    let finish: (r: { ok: boolean; error?: string }) => void = () => {};
    const generate = vi.fn((prompt: string, id: string, signal: AbortSignal) => {
      calls.push({ prompt, id, signal });
      return new Promise<{ ok: boolean; error?: string }>((r) => (finish = r));
    });
    const start = (lineage: AgentJobLineage, line: string) =>
      startImageMention(lineage, parse(line), {
        selfName: "Me",
        channelId: "general",
        usable: () => all,
      handleOf: () => "",
      reachable: async () => true,
      consent: async () => true,
        generate,
        queueFor: () => queue,
        setModel: () => {},
        work,
        notice: (n) => notices.push(n),
      });
    const tick = () => new Promise((r) => setTimeout(r, 0));
    return { work, notices, calls, start, tick, done: (r: { ok: boolean; error?: string }) => finish(r), generate };
  };

  it("runs a message the owner typed, as agent work", async () => {
    const r = rig();
    expect(r.start(LOCAL_LINEAGE, "@gemini-free-img a crow")).toBe(true);
    await r.tick();
    expect(r.calls).toMatchObject([{ prompt: "a crow", id: "img" }]);
    expect(r.work.snapshot().running).toEqual({ agent: pix.name, askedBy: null });
    r.done({ ok: true });
    await r.tick();
    expect(r.work.snapshot().running).toBeNull();
    expect(r.notices).toEqual([]);
  });

  it.each<[string, AgentJobLineage]>([
    ["a peer", { provenance: "remote", rootId: "r1" }],
    ["a chain step or relay", followUpLineage(LOCAL_LINEAGE)],
    ["an untyped local job", { provenance: "local" }],
  ])("refuses %s", async (_name, lineage) => {
    const r = rig();
    r.start(lineage, "@gemini-free-img a crow");
    await r.tick();
    expect(r.generate).not.toHaveBeenCalled();
  });

  it("is never a job another device or a share can run", () => {
    const job = { jobId: "j", from: "Bob", origin: "Bob", agent: pix.name, prompt: "x", hops: 0, ts: 1 };
    for (const local of [true, false]) {
      expect(
        resolveAgentJobConnection(job, {
          local,
          typed: local,
          selfName: "Me",
          crewId: "crew",
          agentShare: { enabled: true, connectionId: "img", crewId: "" },
          connections: all,
        }),
      ).toBeUndefined();
    }
    expect(sharedConnectionsForCrew(all, "crew")).toEqual([]);
    expect(agentHandleFor(pix, all)).toBe("gemini-free-img");
  });

  it("runs one at a time and sends only a hint for an empty prompt", async () => {
    const r = rig();
    r.start(LOCAL_LINEAGE, "@gemini-free-img one");
    r.start(LOCAL_LINEAGE, "@gemini-free-img two");
    expect(r.start(LOCAL_LINEAGE, "@gemini-free-img")).toBe(true);
    await r.tick();
    expect(r.calls).toHaveLength(1);
    expect(r.notices).toHaveLength(1);
    r.done({ ok: true });
    await r.tick();
    expect(r.calls.map((c) => c.prompt)).toEqual(["one", "two"]);
  });

  it("tells the owner why it failed", async () => {
    const r = rig();
    r.start(LOCAL_LINEAGE, "@gemini-free-img a crow");
    await r.tick();
    r.done({ ok: false, error: "rate limited" });
    await r.tick();
    expect(r.notices).toEqual(["rate limited"]);
  });

  it("End now aborts the running one silently and drops the waiting one", async () => {
    const r = rig();
    r.start(LOCAL_LINEAGE, "@gemini-free-img one");
    r.start(LOCAL_LINEAGE, "@gemini-free-img two");
    await r.tick();
    r.work.endNow();
    r.done({ ok: false, error: "late" });
    await r.tick();
    expect(r.calls[0].signal.aborted).toBe(true);
    expect(r.calls).toHaveLength(1);
    expect(r.notices).toEqual([]);
  });

  it("End after queue lets the owner's picture finish", async () => {
    const r = rig();
    r.start(LOCAL_LINEAGE, "@gemini-free-img one");
    r.work.endAfterQueue();
    await r.tick();
    expect(r.calls[0].signal.aborted).toBe(false);
  });

  it("survives leaving the crew", async () => {
    const r = rig();
    r.start(LOCAL_LINEAGE, "@gemini-free-img one");
    await r.tick();
    r.work.sweep();
    expect(r.calls[0].signal.aborted).toBe(false);
  });
});

describe("the card on other app versions", () => {
  it("keeps the fields 1.25 reads; the short name is extra", async () => {
    const { loadChatHistory, saveChatHistory } = await import("./chatHistory");
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    const aiImage = { prompt: "a crow", connection: "Pix", model: "m", handle: "pix-img" };
    // The 1.25 parser, as it was: it picks these three and ignores the rest.
    const old = (rec: Record<string, string>) => ({
      prompt: rec.prompt,
      connection: rec.connection,
      model: rec.model,
    });
    expect(old(aiImage)).toEqual({ prompt: "a crow", connection: "Pix", model: "m" });
    saveChatHistory("c:g", [{ id: 1, text: "", from: "Me", self: true, time: 1, aiImage }], storage);
    expect(loadChatHistory("c:g", storage)[0]?.aiImage).toEqual(aiImage);
  });
});

describe("no request before yes", () => {
  it("holds the request until the question is answered", async () => {
    const generate = vi.fn(async () => ({ ok: true }));
    let answer: (ok: boolean) => void = () => {};
    const work = createAgentWork();
    const queue = createJobQueue();
    startImageMention(LOCAL_LINEAGE, parse("@gemini-free-img a crow"), {
      selfName: "Me",
      channelId: "general",
      usable: () => all,
      handleOf: () => "",
      reachable: async () => true,
      consent: () => new Promise((r) => (answer = r)),
      generate,
      queueFor: () => queue,
      setModel: () => {},
      work,
      notice: () => {},
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(generate).not.toHaveBeenCalled();
    answer(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(generate).not.toHaveBeenCalled();
    expect(work.snapshot().running).toBeNull();
  });
});
