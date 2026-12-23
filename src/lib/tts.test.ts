import { describe, expect, it } from "vitest";
import type { NetFetchArgs, NetFetchFn } from "./connections";
import {
  DEFAULT_ELEVENLABS_VOICE_ID,
  ELEVENLABS_OUTPUT_FORMAT,
  ELEVENLABS_TTS_MODEL,
  TTS_MAX_TEXT_LENGTH,
  elevenLabsSpeechEndpoint,
  synthesizeElevenLabsSpeech,
  summarizeForSpeech,
  validateTtsText,
} from "./tts";

describe("elevenLabsSpeechEndpoint", () => {
  it("builds the text-to-speech URL with default voice and output format", () => {
    expect(elevenLabsSpeechEndpoint("https://api.elevenlabs.io")).toBe(
      `https://api.elevenlabs.io/v1/text-to-speech/${DEFAULT_ELEVENLABS_VOICE_ID}?output_format=${ELEVENLABS_OUTPUT_FORMAT}`,
    );
    expect(
      elevenLabsSpeechEndpoint("https://api.elevenlabs.io/v1/", " voice/1 "),
    ).toBe(
      "https://api.elevenlabs.io/v1/text-to-speech/voice%2F1?output_format=mp3_44100_128",
    );
    expect(
      elevenLabsSpeechEndpoint(
        "https://api.elevenlabs.io",
        "abc",
        "mp3_22050_32",
      ),
    ).toBe(
      "https://api.elevenlabs.io/v1/text-to-speech/abc?output_format=mp3_22050_32",
    );
  });
});

describe("validateTtsText", () => {
  it("trims and rejects empty or overlong text", () => {
    expect(validateTtsText("  hello  ")).toEqual({ ok: true, text: "hello" });
    expect(validateTtsText("   ").ok).toBe(false);
    expect(validateTtsText("x".repeat(TTS_MAX_TEXT_LENGTH + 1)).ok).toBe(false);
  });
});

describe("synthesizeElevenLabsSpeech", () => {
  it("posts through the main-process bridge with xi-api-key and base64 audio", async () => {
    const calls: NetFetchArgs[] = [];
    const netFetchFn: NetFetchFn = async (args) => {
      calls.push(args);
      return {
        status: 200,
        bodyText: "",
        bodyBase64: btoa("mp3-bytes"),
        truncated: false,
      };
    };
    const result = await synthesizeElevenLabsSpeech(
      {
        baseUrl: "https://api.elevenlabs.io",
        voiceId: "voice-1",
        apiKey: "sk-test",
        text: "  Hello crew  ",
      },
      { netFetchFn },
    );
    expect(result).toEqual({ ok: true, audioBase64: btoa("mp3-bytes") });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe(
      "https://api.elevenlabs.io/v1/text-to-speech/voice-1?output_format=mp3_44100_128",
    );
    expect(calls[0]?.responseType).toBe("base64");
    const headers = calls[0]?.headers ?? {};
    expect(headers["xi-api-key"]).toBe("sk-test");
    expect(headers.accept).toBe("audio/mpeg");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
      text: "Hello crew",
      model_id: ELEVENLABS_TTS_MODEL,
    });
  });

  it("falls back to renderer fetch and encodes the binary response", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    const fetchFn = (async (url: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedInit = init;
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () =>
          new Uint8Array([1, 2, 3]).buffer as ArrayBuffer,
      } as unknown as Response;
    }) as typeof fetch;
    const result = await synthesizeElevenLabsSpeech(
      {
        baseUrl: "https://api.elevenlabs.io",
        voiceId: "voice-1",
        apiKey: "sk-test",
        text: "Hi",
      },
      { fetchFn },
    );
    expect(result).toEqual({
      ok: true,
      audioBase64: btoa(String.fromCharCode(1, 2, 3)),
    });
    expect(capturedUrl).toContain("/v1/text-to-speech/voice-1");
    expect(capturedInit?.method).toBe("POST");
    expect(
      ((capturedInit?.headers ?? {}) as Record<string, string>)["xi-api-key"],
    ).toBe("sk-test");
  });

  it("rejects missing key, empty text, HTTP errors, and empty audio", async () => {
    expect(
      await synthesizeElevenLabsSpeech({
        baseUrl: "https://api.elevenlabs.io",
        apiKey: " ",
        text: "hi",
      }),
    ).toEqual({ ok: false, error: "No API key saved for this TTS connection." });

    expect(
      await synthesizeElevenLabsSpeech({
        baseUrl: "https://api.elevenlabs.io",
        apiKey: "sk",
        text: "   ",
      }),
    ).toEqual({ ok: false, error: "Nothing to speak." });

    const unauthorized = await synthesizeElevenLabsSpeech(
      {
        baseUrl: "https://api.elevenlabs.io",
        apiKey: "sk",
        text: "hi",
      },
      {
        netFetchFn: async () => ({
          status: 401,
          bodyText: "",
          truncated: false,
        }),
      },
    );
    expect(unauthorized).toEqual({
      ok: false,
      error: "auth rejected (HTTP 401) — check the API key.",
    });

    const empty = await synthesizeElevenLabsSpeech(
      {
        baseUrl: "https://api.elevenlabs.io",
        apiKey: "sk",
        text: "hi",
      },
      {
        netFetchFn: async () => ({
          status: 200,
          bodyText: "",
          bodyBase64: "",
          truncated: false,
        }),
      },
    );
    expect(empty).toEqual({
      ok: false,
      error: "bad response — ElevenLabs returned no audio.",
    });
  });

  it("maps network failures honestly", async () => {
    const result = await synthesizeElevenLabsSpeech(
      {
        baseUrl: "https://api.elevenlabs.io",
        apiKey: "sk",
        text: "hi",
      },
      {
        fetchFn: (async () => {
          throw new TypeError("offline");
        }) as unknown as typeof fetch,
      },
    );
    expect(result).toEqual({
      ok: false,
      error: "network — couldn't reach ElevenLabs.",
    });
  });
});

describe("summarizeForSpeech", () => {
  it("keeps short replies intact and leaves chat text untouched", () => {
    expect(summarizeForSpeech("OpenCode is ready.")).toBe("OpenCode is ready.");
    expect(summarizeForSpeech("  Hello   crew!  ")).toBe("Hello crew!");
  });

  it("cuts long replies to at most two short sentences with an ellipsis", () => {
    const long = "First sentence is short. Second sentence is also fairly short. Third sentence would make the voice reply far too long to listen to in a call.";
    const out = summarizeForSpeech(long);
    expect(out).toBe("First sentence is short. Second sentence is also fairly short. …");
    expect(out.length).toBeLessThanOrEqual(260 + 2);
  });

  it("strips code blocks/markdown/URLs and hard-caps long single sentences", () => {
    const text = "## Heading\n```ts\nconst secret = 1;\n```\nLots of words " + "word ".repeat(100);
    const out = summarizeForSpeech(text, 80);
    expect(out).not.toContain("const secret");
    expect(out).not.toContain("##");
    expect(out.length).toBeLessThanOrEqual(82);
    expect(out.endsWith("…")).toBe(true);
  });
});
