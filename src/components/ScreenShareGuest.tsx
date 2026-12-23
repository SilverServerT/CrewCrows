import { useEffect, useRef } from "react";
import { config } from "../config";
import type { Channel } from "../config";
import type { Crew } from "../lib/crews";
import { buildObsShareUrl, buildScreenShareUrl, VdoPeerTracker } from "../lib/vdo";

type Props = {
  crew: Crew;
  channel: Channel | null;
  displayName: string;
  screenSharing: boolean;
  screenMode: "native" | "obs" | null;
  screenObsDeviceId: string | null;
  screenSession: number;
  /** Passive VDO screen-share-state=false signal from this guest iframe. */
  onStopped?: () => void;
};

export function ScreenShareGuest({
  crew,
  channel,
  displayName,
  screenSharing,
  screenMode,
  screenObsDeviceId,
  screenSession,
  onStopped,
}: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const onStoppedRef = useRef(onStopped);
  useEffect(() => {
    onStoppedRef.current = onStopped;
  }, [onStopped]);

  // Passive listener only: never send commands to this guest and never
  // touch the main webcam/chat guest. The screen guest's own iframe posts
  // VDO events to the parent; a `screen-share-state` false means the
  // picker was cancelled or the capture stopped.
  useEffect(() => {
    if (!screenSharing || !channel || channel.mode === "idle") return;
    let sawActive = false;
    const tracker = new VdoPeerTracker({
      onScreenShareState: (active) => {
        if (active) {
          sawActive = true;
          return;
        }
        // Native screenshare reports cancel/stop as false even before
        // any true; OBS camera guests only reset after we saw active.
        if (sawActive || screenMode === "native") {
          onStoppedRef.current?.();
        }
      },
    });
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      if (event.origin !== config.vdoOrigin) return;
      if (!event.data || typeof event.data !== "object") return;
      tracker.handle(event.data as Record<string, unknown>);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [screenSharing, screenMode, screenSession, channel]);

  if (!screenSharing || !channel || channel.mode === "idle") return null;
  return (
    <iframe
      ref={frameRef}
      key={`${crew.id}:${channel.id}:${screenSession}`}
      className="presence-frame screen-share-frame"
      src={
        screenMode === "obs" && screenObsDeviceId
          ? buildObsShareUrl({
              displayName,
              channel,
              room: crew.room,
              password: crew.password,
              deviceId: screenObsDeviceId,
            })
          : buildScreenShareUrl({
              displayName,
              channel,
              room: crew.room,
              password: crew.password,
            })
      }
      title="Crew screen share"
      aria-hidden
      tabIndex={-1}
      allow="camera;display-capture;autoplay"
    />
  );
}
