/**
 * Pure level math for the mic tester (Settings → Audio): peak deviation
 * of time-domain samples (Uint8Array from AnalyserNode, silence = 128)
 * plus a peak-decay envelope so the bar falls smoothly between frames.
 */

export function computePeakLevel(samples: Uint8Array): number {
  let peak = 0;
  for (const value of samples) {
    const deviation = Math.abs(value - 128) / 128;
    if (deviation > peak) peak = deviation;
  }
  return peak;
}

/** Envelope follower: fast attack, decay by `decay` per call. */
export function decayPeak(previous: number, instant: number, decay = 0.85): number {
  const decayed = previous * decay;
  return instant > decayed ? instant : decayed;
}

/** Speaking threshold shared with the roster meter (Sidebar). */
export const MIC_SPEAKING_THRESHOLD = 0.08;

export function isSpeakingLevel(level: number): boolean {
  return level > MIC_SPEAKING_THRESHOLD;
}
