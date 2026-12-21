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
  /** Hand the VDO theme CSS to the main process for in-app injection. */
  setVdoTheme: (css: string) => Promise<void>;
  /** Send a VDO.Ninja iframe-API command to the popped-out stage. */
  sendStageCommand: (message: Record<string, unknown>) => void;
  /** Subscribe to VDO.Ninja event payloads forwarded from the stage window. */
  onStageEvent: (
    handler: (payload: Record<string, unknown>) => void,
  ) => () => void;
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
