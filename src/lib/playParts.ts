import type { SpeechStopped } from "./whisperInbox";

export type PartResult = {
  ok: boolean;
  error?: string;
  stopped?: SpeechStopped;
};

/** Sound that announces one speech. Resolves when the speech may start. */
export type SpeechCue = () => Promise<void>;

/**
 * Speak pieces one after another. The next piece is made while the current one
 * plays. Ends at the first piece that fails or is stopped. `play` calls `cue`
 * right before its sound starts; only the first piece gets one.
 */
export async function playParts<Speech>(
  parts: string[],
  synthesize: (text: string) => Promise<Speech>,
  play: (speech: Speech, cue?: SpeechCue) => Promise<PartResult>,
  cue?: SpeechCue,
): Promise<PartResult> {
  let next = synthesize(parts[0] ?? "");
  for (let i = 0; ; i += 1) {
    const speech = await next;
    const following = parts[i + 1];
    if (following !== undefined) next = synthesize(following);
    const result = await play(speech, i === 0 ? cue : undefined);
    // Something was heard already, so it was cut short.
    if (result.stopped && i > 0) return { ...result, stopped: "cut" };
    if (!result.ok || result.stopped || following === undefined) return result;
  }
}
