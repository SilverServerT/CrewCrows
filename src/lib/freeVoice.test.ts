import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addConnection, saveConnections, type ConnectionEntry } from "./connections";
import { setSecret } from "./connectionSecrets";
import {
  DEFAULT_FREE_VOICE,
  FREE_VOICE_URL,
  freeVoiceId,
  splitForFreeVoice,
} from "./freeVoice";
import {
  findReadyTtsConnection,
  speechParts,
  synthesizeReadySpeech,
  TTS_MAX_TEXT_LENGTH,
} from "./tts";

const LONG =
  "Your build is done. All 82 screens passed, and version 1.28 is ready. " +
  "I also looked at the two older problems you mentioned, and both are gone now. " +
  "Do you want me to put it online, or would you like to try it yourself first?";

describe("free voice texts and voices", () => {
  it("keeps a known voice and replaces any other", () => {
    expect(freeVoiceId("zoey")).toBe("zoey");
    expect(freeVoiceId("21m00Tcm4TlvDq8ikWAM")).toBe(DEFAULT_FREE_VOICE);
    expect(freeVoiceId(undefined)).toBe(DEFAULT_FREE_VOICE);
  });

  it("splits at sentences without losing words, and starts small", () => {
    const parts = splitForFreeVoice(LONG);
    expect(parts.join(" ")).toBe(LONG);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0].length).toBeLessThanOrEqual(80);
    expect(splitForFreeVoice("  Hi  there. ")).toEqual(["Hi there."]);
  });

  it("cuts text without sentences to pieces the main process accepts", () => {
    const words = "word ".repeat(400).trim();
    expect(splitForFreeVoice(words).join(" ")).toBe(words);
    for (const text of [words, "x".repeat(2000), "a, ".repeat(600)]) {
      for (const part of splitForFreeVoice(text)) {
        expect(part.length).toBeGreaterThan(0);
        expect(part.length).toBeLessThanOrEqual(240);
      }
    }
  });
});

describe("which voice speaks", () => {
  const freeVoiceSpeak = vi.fn();
  let list: ConnectionEntry[];
  const add = (templateId: string, url: string, model?: string) => {
    const result = addConnection(list, {
      name: templateId,
      kind: "tts",
      url,
      templateId,
      model,
    });
    if (!result.ok) throw new Error(result.error);
    list = result.connections;
    return result.connection;
  };

  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    freeVoiceSpeak.mockReset().mockResolvedValue({ ok: true, audioBase64: "AA==" });
    vi.stubGlobal("window", { crewDesktop: { freeVoiceSpeak } });
    list = [];
    const paid = add("elevenlabs", "https://api.elevenlabs.io");
    setSecret(paid.id, { secret: "test-key" });
    add("free-voice", "https://ignored.example", "zoey");
    saveConnections(list);
  });
  afterEach(() => void vi.unstubAllGlobals());

  it("uses the free voice while it is on, else ElevenLabs", () => {
    expect(findReadyTtsConnection()).toMatchObject({
      templateId: "free-voice",
      url: FREE_VOICE_URL,
    });
    expect(speechParts(LONG).length).toBeGreaterThan(1);
    saveConnections(
      list.map((c) =>
        c.templateId === "free-voice" ? { ...c, enabled: false } : c,
      ),
    );
    expect(findReadyTtsConnection()?.templateId).toBe("elevenlabs");
    expect(speechParts(LONG)).toEqual([LONG]);
  });

  it("speaks in the chosen voice and never falls back to the paid one", async () => {
    const netFetchFn = vi.fn();
    await expect(synthesizeReadySpeech("hi", { netFetchFn })).resolves.toMatchObject({
      ok: true,
      mime: "audio/wav",
    });
    expect(freeVoiceSpeak).toHaveBeenCalledWith({ text: "hi", voice: "zoey" });
    freeVoiceSpeak.mockRejectedValue(new Error("gone"));
    await expect(synthesizeReadySpeech("hi", { netFetchFn })).resolves.toMatchObject({
      ok: false,
    });
    expect(netFetchFn).not.toHaveBeenCalled();
  });

  it("says a message is too long instead of speaking a part of it", async () => {
    const parts = speechParts("a. ".repeat(TTS_MAX_TEXT_LENGTH));
    expect(parts).toHaveLength(1);
    await expect(synthesizeReadySpeech(parts[0])).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("too long"),
    });
  });
});
