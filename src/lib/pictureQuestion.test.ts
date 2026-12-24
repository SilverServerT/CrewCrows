import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearPictureConsent } from "./pictureCost";
import type { ConnectionEntry } from "./connections";
import { createPictureQuestions } from "./pictureQuestion";

const bot: ConnectionEntry = {
  id: "p",
  name: "Pix",
  kind: "image",
  url: "http://127.0.0.1:1/",
  templateId: "gemini-image",
  model: "gemini-3.1-flash-image",
};
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});

describe("the question before a paid picture", () => {
  it("waits for yes, and remembers only when told, per model", async () => {
    const q = createPictureQuestions();
    let agreed: boolean | undefined;
    void q.ask(bot, "pix-img").then((v) => (agreed = v));
    await tick();
    expect(agreed).toBeUndefined();
    expect(q.current()).toMatchObject({
      botName: "pix-img",
      model: "gemini-3.1-flash-image",
      cost: { kind: "paid", usd: 0.067 },
    });
    q.answer(true, true);
    await tick();
    expect(agreed).toBe(true);
    expect(await q.ask(bot, "pix-img")).toBe(true);
    expect(q.current()).toBeNull();

    void q.ask({ ...bot, model: "gemini-3-pro-image" }, "pix-img");
    await tick();
    expect(q.current()?.model).toBe("gemini-3-pro-image");
    q.answer(false, false);
    clearPictureConsent("p");
    void q.ask(bot, "pix-img");
    await tick();
    expect(q.current()).not.toBeNull();
  });

  it("asks nothing for a free one", async () => {
    const q = createPictureQuestions();
    expect(await q.ask({ ...bot, templateId: "comfyui-image" }, "c-img")).toBe(true);
  });

  it("holds one question at a time", async () => {
    const q = createPictureQuestions();
    const first = q.ask(bot, "one");
    const second = q.ask(bot, "two");
    await tick();
    expect(q.current()?.botName).toBe("one");
    q.answer(false, false);
    expect(await first).toBe(false);
    await tick();
    expect(q.current()?.botName).toBe("two");
    q.answer(true, false);
    expect(await second).toBe(true);
  });

  it("is closed by ending the work and by leaving the crew", async () => {
    const q = createPictureQuestions();
    const ended = new AbortController();
    const first = q.ask(bot, "one", ended.signal);
    await tick();
    ended.abort();
    expect(await first).toBe(false);
    expect(q.current()).toBeNull();
    const waiting = [q.ask(bot, "two"), q.ask(bot, "three")];
    await tick();
    q.close();
    expect(await Promise.all(waiting)).toEqual([false, false]);
    expect(await q.ask(bot, "later")).toBe(false);
    expect(q.current()).toBeNull();
  });
});
