import { useSyncExternalStore } from "react";
import type { LevelStore } from "../lib/levels";

/** One sound level. Only the component that asks renders when it changes. */
export function useLevel(
  store: LevelStore,
  read: (levels: Record<string, number>) => number | null,
): number | null {
  const snapshot = () => read(store.get());
  return useSyncExternalStore(store.subscribe, snapshot, snapshot);
}
