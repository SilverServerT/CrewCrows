import { useEffect, useRef } from "react";
import { config } from "../config";
import {
  parsePresenceAgentGroups,
  parsePresenceCameraVideoCounts,
  parsePresenceCounts,
  parsePresenceScreenStreams,
  parsePresenceStreamGroups,
  parsePresenceStreamVideo,
  parsePresenceVideoCounts,
  type PresenceScreenStream,
  type PresenceStreamGroups,
} from "../lib/vdo";

type Props = {
  url: string;
  onCounts: (counts: Record<string, number>) => void;
  onStreamGroups?: (groups: PresenceStreamGroups) => void;
  onVideoCounts?: (counts: Record<string, number>) => void;
  /** Legacy AI agent guests currently in each group (labels). */
  onAgentGroups?: (groups: Record<string, string[]>) => void;
  /** Per-stream videoVisible map (tiles layout slot on/off). */
  onStreamVideo?: (video: Record<string, boolean>) => void;
  /** Per-group visible *camera* counts (screen shares excluded). */
  onCameraVideoCounts?: (counts: Record<string, number>) => void;
  /** Screen-share streams in the room (metadata/backdrop). */
  onScreenStreams?: (streams: Record<string, PresenceScreenStream>) => void;
};

/**
 * Hidden director iframe that polls VDO `getDetails` for per-room guest
 * counts. Renders a 2px offscreen iframe; `&pauseinvisible` on the URL
 * pauses director-side media decoding.
 */
export function PresenceObserver({ url, onCounts, onStreamGroups, onVideoCounts, onStreamVideo, onAgentGroups, onCameraVideoCounts, onScreenStreams }: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const onCountsRef = useRef(onCounts);
  const onStreamGroupsRef = useRef(onStreamGroups);
  const onVideoCountsRef = useRef(onVideoCounts);
  const onStreamVideoRef = useRef(onStreamVideo);
  const onAgentGroupsRef = useRef(onAgentGroups);
  const onCameraVideoCountsRef = useRef(onCameraVideoCounts);
  const onScreenStreamsRef = useRef(onScreenStreams);
  useEffect(() => {
    onCountsRef.current = onCounts;
  }, [onCounts]);
  useEffect(() => {
    onStreamGroupsRef.current = onStreamGroups;
  }, [onStreamGroups]);
  useEffect(() => {
    onVideoCountsRef.current = onVideoCounts;
  }, [onVideoCounts]);
  useEffect(() => {
    onStreamVideoRef.current = onStreamVideo;
  }, [onStreamVideo]);
  useEffect(() => {
    onAgentGroupsRef.current = onAgentGroups;
  }, [onAgentGroups]);
  useEffect(() => {
    onCameraVideoCountsRef.current = onCameraVideoCounts;
  }, [onCameraVideoCounts]);
  useEffect(() => {
    onScreenStreamsRef.current = onScreenStreams;
  }, [onScreenStreams]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let refreshTimer: number | null = null;

    const refresh = () => {
      frame.contentWindow?.postMessage(
        { action: "getDetails", cib: "crew-presence" },
        config.vdoOrigin,
      );
    };
    const schedule = () => {
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(refresh, 400);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      if (event.origin !== config.vdoOrigin) return;
      const data = event.data;
      if (!data || typeof data !== "object") return;
      const payload = data as Record<string, unknown>;
      if (payload.cib === "crew-presence") {
        onCountsRef.current(parsePresenceCounts(payload));
        onStreamGroupsRef.current?.(parsePresenceStreamGroups(payload));
        onVideoCountsRef.current?.(parsePresenceVideoCounts(payload));
        onStreamVideoRef.current?.(parsePresenceStreamVideo(payload));
        onAgentGroupsRef.current?.(parsePresenceAgentGroups(payload));
        onCameraVideoCountsRef.current?.(parsePresenceCameraVideoCounts(payload));
        onScreenStreamsRef.current?.(parsePresenceScreenStreams(payload));
      } else if (String(payload.action ?? "").includes("guest")) {
        schedule();
      }
    };

    window.addEventListener("message", onMessage);
    const interval = window.setInterval(refresh, 8000);
    refresh();
    return () => {
      window.removeEventListener("message", onMessage);
      window.clearInterval(interval);
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
    };
  }, [url]);

  return (
    <iframe
      ref={frameRef}
      className="presence-frame"
      src={url}
      title="Crew presence"
      aria-hidden
      tabIndex={-1}
    />
  );
}
