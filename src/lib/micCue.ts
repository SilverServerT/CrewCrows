/**
 * Short audible cue for mic mute/unmute when using the hotkey (you may not
 * be looking at the window). Uses a tiny Web Audio oscillator — no assets.
 */

type AudioContextLike = {
  createOscillator: () => {
    type: string;
    frequency: { value: number };
    connect: (destination: unknown) => void;
    start: (when?: number) => void;
    stop: (when?: number) => void;
  };
  createGain: () => {
    gain: {
      setValueAtTime: (value: number, when?: number) => void;
      exponentialRampToValueAtTime: (value: number, when?: number) => void;
    };
    connect: (destination: unknown) => void;
  };
  destination: unknown;
  currentTime: number;
  close?: () => void | Promise<void>;
};

type AudioContextCtor = new () => AudioContextLike;

export function playMicMuteCue(
  muted: boolean,
  deps: { AudioContextCtor?: AudioContextCtor | null } = {},
): boolean {
  const Ctor =
    deps.AudioContextCtor === null
      ? undefined
      : (deps.AudioContextCtor ??
        (typeof globalThis !== "undefined"
          ? ((globalThis as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }).AudioContext ??
            (globalThis as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext)
          : undefined));
  if (!Ctor) return false;
  try {
    const ctx = new Ctor();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    osc.type = "sine";
    osc.frequency.value = muted ? 320 : 720;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
    if (typeof ctx.close === "function") {
      setTimeout(() => {
        try {
          void ctx.close?.();
        } catch {
          // Best effort.
        }
      }, 180);
    }
    return true;
  } catch {
    return false;
  }
}
