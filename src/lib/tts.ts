/**
 * Text-to-speech for chat, whispers and room voice: the free voice on this
 * computer (freeVoice.ts), or ElevenLabs.
 *
 * Owner-only by construction: runs on THIS device with the locally saved
 * API key of a "tts" connection — never shared with the crew and never
 * callable by peers. Requests go through the Electron main-process fetch
 * proxy when available (CORS-proof; binary response returned as base64),
 * falling back to renderer fetch in browser/dev/tests.
 */

import { getSecret } from "./connectionSecrets";
import {
  isConnectionEnabled,
  joinUrlPath,
  loadConnections,
  type ConnectionEntry,
} from "./connections";
import {
  hasFreeVoice,
  isFreeVoice,
  speakFreeVoice,
  splitForFreeVoice,
} from "./freeVoice";
import { bridgeNetFetch, isAbortError, type NetFetchFn } from "./netBridge";
import { templateById } from "./connectionTemplates";

export const ELEVENLABS_TTS_MODEL = "eleven_multilingual_v2";
export const ELEVENLABS_OUTPUT_FORMAT = "mp3_44100_128";
export const DEFAULT_ELEVENLABS_VOICE_ID = "21m00Tcm4TlvDq8ikWAM";
export const TTS_TIMEOUT_MS = 60_000;
export const TTS_MAX_TEXT_LENGTH = 2500;

export type SynthesizeElevenLabsInput = {
  baseUrl: string;
  voiceId?: string;
  apiKey: string;
  text: string;
  modelId?: string;
  outputFormat?: string;
};

export type SynthesizeElevenLabsDeps = {
  /** Main-process proxy transport (tests inject a fake). */
  netFetchFn?: NetFetchFn;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
};

export type SynthesizeElevenLabsResult =
  | { ok: true; audioBase64: string }
  | { ok: false; error: string };

export type ReadySpeechResult =
  | {
      ok: true;
      audioBase64: string;
      mime: "audio/mpeg" | "audio/wav";
      connection: ConnectionEntry;
    }
  | { ok: false; error: string };

/** Speech connections that can be used: turned on, and with a key if one is needed. */
export function isTtsConnectionReady(c: ConnectionEntry): boolean {
  if (c.kind !== "tts" || !isConnectionEnabled(c)) return false;
  if (isFreeVoice(c)) return hasFreeVoice();
  const template = templateById(c.templateId ?? undefined);
  if (template?.auth.type === "none") return true;
  return Boolean(getSecret(c.id)?.secret);
}

/** The voice in use: the free one when it is turned on, else ElevenLabs. */
export function findReadyTtsConnection(): ConnectionEntry | null {
  const ready = loadConnections().filter(isTtsConnectionReady);
  return (
    ready.find(isFreeVoice) ??
    ready.find((c) => c.templateId === "elevenlabs") ??
    null
  );
}

/**
 * The pieces to speak one after another. The free voice makes sound only a few
 * times faster than it plays, so long text starts with its first sentence.
 */
export function speechParts(text: string): string[] {
  const connection = findReadyTtsConnection();
  if (!connection || !isFreeVoice(connection)) return [text];
  const checked = validateTtsText(text);
  return checked.ok ? splitForFreeVoice(checked.text) : [text];
}

/** Spoken agent replies are capped to a short summary (chat keeps full text). */
export const SPOKEN_AGENT_MAX_CHARS = 260;
export const SPOKEN_AGENT_MAX_SENTENCES = 2;

function stripForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " (code block omitted) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " (image) ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, " (link) ")
    .replace(/^[-#>*]+\s*/gm, "")
    .replace(/[*_~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Turn a long agent reply into a brief spoken summary: up to two sentences /
 * ~260 chars (ellipsis when cut). Chat still shows the full answer.
 */
export function summarizeForSpeech(
  rawText: string,
  maxChars: number = SPOKEN_AGENT_MAX_CHARS,
  maxSentences: number = SPOKEN_AGENT_MAX_SENTENCES,
): string {
  const clean = stripForSpeech(typeof rawText === "string" ? rawText : "");
  if (!clean) return "";
  const sentences = clean.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) ?? [clean];
  let summary = "";
  for (let i = 0; i < Math.min(maxSentences, sentences.length); i += 1) {
    const sentence = (sentences[i] ?? "").trim();
    if (!sentence) continue;
    const next = summary ? `${summary} ${sentence}` : sentence;
    if (next.length > maxChars) break;
    summary = next;
  }
  if (!summary) {
    const slice = clean.slice(0, maxChars).trimEnd();
    const boundary = Math.max(slice.lastIndexOf(" "), slice.lastIndexOf(","), slice.lastIndexOf(";"));
    const cut = boundary > maxChars * 0.5 ? slice.slice(0, boundary) : slice;
    summary = `${cut.replace(/[,;:]$/, "")}…`;
  } else if (summary.length < clean.length) {
    summary = `${summary.replace(/\s+$/, "")} …`;
  }
  return summary;
}

export function elevenLabsSpeechEndpoint(
  baseUrl: string,
  voiceId?: string,
  outputFormat: string = ELEVENLABS_OUTPUT_FORMAT,
): string {
  const voice = (voiceId ?? "").trim() || DEFAULT_ELEVENLABS_VOICE_ID;
  const path = `/v1/text-to-speech/${encodeURIComponent(voice)}`;
  const joined = joinUrlPath(baseUrl, path);
  try {
    const url = new URL(joined);
    url.searchParams.set("output_format", outputFormat);
    return url.href;
  } catch {
    return `${joined}?output_format=${encodeURIComponent(outputFormat)}`;
  }
}

export function validateTtsText(
  text: string,
): { ok: true; text: string } | { ok: false; error: string } {
  const trimmed = typeof text === "string" ? text.trim() : "";
  if (!trimmed) return { ok: false, error: "Nothing to speak." };
  if (trimmed.length > TTS_MAX_TEXT_LENGTH) {
    return {
      ok: false,
      error: `Message is too long to speak (max ${TTS_MAX_TEXT_LENGTH} characters).`,
    };
  }
  return { ok: true, text: trimmed };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function statusError(status: number): string {
  if (status === 400 || status === 422) {
    return `ElevenLabs rejected the request (HTTP ${status}) — check the voice ID and text.`;
  }
  if (status === 401 || status === 403) {
    return `auth rejected (HTTP ${status}) — check the API key.`;
  }
  if (status === 404) {
    return "voice not found (HTTP 404) — check the voice ID.";
  }
  if (status === 429) {
    return "rate limited (HTTP 429) — try again shortly.";
  }
  return `ElevenLabs answered HTTP ${status}.`;
}

/**
 * Synthesize speech using a specific connection or the voice in use on this
 * device. Shared by chat speaker clicks, owner-only
 * agent whispers, and public VDO room voice.
 */
export async function synthesizeReadySpeech(
  text: string,
  deps: SynthesizeElevenLabsDeps & { connection?: ConnectionEntry | null } = {},
): Promise<ReadySpeechResult> {
  const connection =
    deps.connection === undefined ? findReadyTtsConnection() : deps.connection;
  if (!connection) {
    return {
      ok: false,
      error:
        "Add a voice first: Settings → Connections → Free voice or ElevenLabs.",
    };
  }
  if (isFreeVoice(connection)) {
    const checked = validateTtsText(text);
    if (!checked.ok) return checked;
    const spoken = await speakFreeVoice(checked.text, connection.model);
    return spoken.ok ? { ...spoken, mime: "audio/wav", connection } : spoken;
  }
  const secret = getSecret(connection.id);
  if (!secret?.secret) {
    return {
      ok: false,
      error:
        "That TTS connection has no API key saved — edit it in Settings → Connections.",
    };
  }
  const result = await synthesizeElevenLabsSpeech(
    {
      baseUrl: connection.url,
      voiceId:
        (connection.model ?? "").trim() || DEFAULT_ELEVENLABS_VOICE_ID,
      apiKey: secret.secret,
      text,
      modelId: ELEVENLABS_TTS_MODEL,
    },
    deps,
  );
  if (!result.ok) return result;
  return { ...result, mime: "audio/mpeg", connection };
}

export async function synthesizeElevenLabsSpeech(
  input: SynthesizeElevenLabsInput,
  deps: SynthesizeElevenLabsDeps = {},
): Promise<SynthesizeElevenLabsResult> {
  const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  if (!apiKey) {
    return { ok: false, error: "No API key saved for this TTS connection." };
  }
  const checked = validateTtsText(input.text);
  if (!checked.ok) return checked;
  const url = elevenLabsSpeechEndpoint(
    input.baseUrl,
    input.voiceId,
    input.outputFormat,
  );
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "xi-api-key": apiKey,
    accept: "audio/mpeg",
  };
  const body = JSON.stringify({
    text: checked.text,
    model_id: (input.modelId ?? "").trim() || ELEVENLABS_TTS_MODEL,
  });
  const timeoutMs = deps.timeoutMs ?? TTS_TIMEOUT_MS;
  const netFetchFn =
    deps.netFetchFn ?? (!deps.fetchFn ? bridgeNetFetch() : undefined);

  if (netFetchFn) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res = await Promise.race([
        netFetchFn({
          url,
          method: "POST",
          headers,
          body,
          timeoutMs,
          responseType: "base64",
        }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new DOMException("aborted", "AbortError")),
            timeoutMs,
          );
        }),
      ]);
      if (res.status < 200 || res.status >= 300) {
        return { ok: false, error: statusError(res.status) };
      }
      const audioBase64 =
        typeof res.bodyBase64 === "string" ? res.bodyBase64 : "";
      if (!audioBase64) {
        return {
          ok: false,
          error: "bad response — ElevenLabs returned no audio.",
        };
      }
      return { ok: true, audioBase64 };
    } catch (err) {
      if (isAbortError(err)) {
        return { ok: false, error: "timeout — ElevenLabs didn't answer in time." };
      }
      return { ok: false, error: "network — couldn't reach ElevenLabs." };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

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
    if (!res.ok) {
      return { ok: false, error: statusError(res.status) };
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await res.arrayBuffer());
    } catch {
      return { ok: false, error: "bad response — couldn't read ElevenLabs audio." };
    }
    if (bytes.length === 0) {
      return {
        ok: false,
        error: "bad response — ElevenLabs returned no audio.",
      };
    }
    return { ok: true, audioBase64: bytesToBase64(bytes) };
  } catch (err) {
    if (isAbortError(err)) {
      return { ok: false, error: "timeout — ElevenLabs didn't answer in time." };
    }
    return { ok: false, error: "network — couldn't reach ElevenLabs." };
  } finally {
    clearTimeout(timer);
  }
}
