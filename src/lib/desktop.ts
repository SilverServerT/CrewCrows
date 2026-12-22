/**
 * Renderer-side handle to the Electron main process (injected by
 * electron/preload.cjs). `null` in a plain browser tab.
 */
export type CrewDesktop = {
  isDesktop: true;
  platform: string;
  /** Bring the main window to front (notification click, etc.). */
  focusWindow: () => Promise<void>;
  /** Show a native desktop notification (click focuses the window). */
  notify: (title: string, body?: string) => Promise<void>;
  /** Toggle/enforce always-on-top for the main window. Resolves to the new state. */
  setPinned: (pinned: boolean) => Promise<boolean>;
  isPinned: () => Promise<boolean>;
  onPinnedChanged: (handler: (pinned: boolean) => void) => () => void;
  /** Open the popped-out stage window for a VDO.Ninja URL. */
  openStage: (opts: { url: string; title: string }) => Promise<boolean>;
  closeStage: () => Promise<void>;
  isStageOpen: () => Promise<boolean>;
  onStageClosed: (handler: () => void) => () => void;
  /** Send a VDO.Ninja iframe-API command to the popped-out stage. */
  sendStageCommand: (message: Record<string, unknown>) => void;
  /** Subscribe to VDO.Ninja event payloads forwarded from the stage window. */
  onStageEvent: (
    handler: (payload: Record<string, unknown>) => void,
  ) => () => void;
  /** Subscribe to auto-update events from the main process. */
  onUpdateEvent: (handler: (info: CrewUpdateInfo) => void) => () => void;
  /** Download a pending update (falls back to the releases page). */
  downloadUpdate: () => Promise<{ ok: boolean }>;
  /** Restart into a downloaded update. */
  quitAndInstallUpdate: () => Promise<void>;
  /** Open the GitHub releases page in the system browser. */
  openReleases: () => Promise<void>;
  /** Subscribe to validated crew://join/<code> deep-link deliveries. */
  onJoinLink: (handler: (code: string) => void) => () => void;
};

export type CrewUpdateInfo = {
  type: "available" | "downloaded" | "error";
  version: string;
  /** True for a cross-major update (manual install via releases page). */
  major?: boolean;
};

declare global {
  interface Window {
    crewDesktop?: CrewDesktop;
  }
}

export function getDesktop(): CrewDesktop | null {
  if (typeof window === "undefined") return null;
  return window.crewDesktop ?? null;
}
