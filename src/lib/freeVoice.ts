// The "Free voice" connection: a small English speech model the owner downloads
// once. The main process keeps the files and makes the sound (electron/ipc/voice.cjs);
// the text never leaves this computer.

import { getDesktop } from "./desktop";

export const FREE_VOICE_TEMPLATE_ID = "free-voice";
/** Stands in for the address every connection has; nothing is contacted. */
export const FREE_VOICE_URL = "free-voice://local";
export const DEFAULT_FREE_VOICE = "easton";

/** Same ids as VOICE_FILES in electron/freeVoiceFiles.cjs. */
export const FREE_VOICES = [
  { id: "easton", label: "Easton (US, male)" },
  { id: "russell", label: "Russell (US, male)" },
  { id: "sterling", label: "Sterling (US, male)" },
  { id: "zoey", label: "Zoey (US, female)" },
  { id: "juniper", label: "Juniper (US, female)" },
  { id: "marlowe", label: "Marlowe (US, female)" },
  { id: "maeve", label: "Maeve (UK, female)" },
  { id: "captain-silas", label: "Captain Silas (pirate)" },
] as const;

const NEEDS_APP = "The free voice needs the CrewCrows desktop app.";
/** The main process refuses more than 1000 characters at once. */
const PART_MAX = 240;
const PART_MIN = 80;

export type FreeVoiceResult =
  | { ok: true; audioBase64: string }
  | { ok: false; error: string };

export function isFreeVoice(conn: { templateId?: string }): boolean {
  return conn.templateId === FREE_VOICE_TEMPLATE_ID;
}

export function hasFreeVoice(): boolean {
  return Boolean(getDesktop()?.freeVoiceSpeak);
}

export function freeVoiceId(model: string | undefined): string {
  const known = FREE_VOICES.some((v) => v.id === model);
  return known && model ? model : DEFAULT_FREE_VOICE;
}

/** Cut one overlong sentence at a comma or space. */
function cutSentence(sentence: string): string[] {
  const parts: string[] = [];
  let rest = sentence;
  while (rest.length > PART_MAX) {
    const slice = rest.slice(0, PART_MAX);
    const comma = slice.lastIndexOf(", ") + 1;
    const space = slice.lastIndexOf(" ");
    const at = comma > PART_MAX / 2 ? comma : space > 0 ? space : PART_MAX;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  return rest ? [...parts, rest] : parts;
}

/**
 * Whole sentences, starting small so sound comes quickly. Each piece is at most
 * about twice the one before it, so it is ready before that one has played.
 */
export function splitForFreeVoice(text: string): string[] {
  const sentences = text
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?…])\s+/)
    .flatMap(cutSentence);
  const parts: string[] = [];
  let part = "";
  let limit = PART_MIN;
  for (const sentence of sentences) {
    const joined = part ? `${part} ${sentence}` : sentence;
    if (part && joined.length > limit) {
      parts.push(part);
      limit = Math.min(PART_MAX, Math.max(PART_MIN, part.length * 2));
      part = sentence;
    } else {
      part = joined;
    }
  }
  return part ? [...parts, part] : parts;
}

export async function speakFreeVoice(
  text: string,
  model: string | undefined,
): Promise<FreeVoiceResult> {
  const desktop = getDesktop();
  if (!desktop?.freeVoiceSpeak) return { ok: false, error: NEEDS_APP };
  try {
    return await desktop.freeVoiceSpeak({ text, voice: freeVoiceId(model) });
  } catch {
    return { ok: false, error: "The free voice couldn't speak. Try again." };
  }
}

/** The Test button: speaks one line in the chosen voice. */
export async function testFreeVoice(
  model: string | undefined,
): Promise<{ tone: "ok" | "error"; text: string }> {
  const result = await speakFreeVoice(
    "Hello, this is how I sound in Crew.",
    model,
  );
  if (!result.ok) return { tone: "error", text: result.error };
  try {
    await new Audio(`data:audio/wav;base64,${result.audioBase64}`).play();
  } catch {
    return { tone: "error", text: "Couldn't play the audio." };
  }
  return { tone: "ok", text: "The free voice works." };
}

/** Delete the downloaded files. */
export function forgetFreeVoice(): void {
  void getDesktop()?.freeVoiceRemove?.().catch(() => {});
}
