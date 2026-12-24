import { useEffect, useState } from "react";

export const SPEAKING_HOLD_MS = 900;

/**
 * Keep a speaking highlight on for a moment after the level drops, so pauses
 * between words don't make it flash. Ends by its own timer: a constant level
 * causes no re-render that could end it.
 */
export function useSpeakingHold(raw: boolean): boolean {
  const [held, setHeld] = useState(false);
  if (raw && !held) setHeld(true);
  useEffect(() => {
    if (raw || !held) return;
    const timer = setTimeout(() => setHeld(false), SPEAKING_HOLD_MS);
    return () => clearTimeout(timer);
  }, [raw, held]);
  return raw || held;
}
