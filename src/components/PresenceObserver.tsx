import { useEffect, useRef } from "react";
import { config } from "../config";
import { parsePresenceCounts } from "../lib/vdo";

type Props = {
  url: string;
  onCounts: (counts: Record<string, number>) => void;
};

/**
 * Hidden director iframe that polls VDO `getDetails` for per-room guest
 * counts. Renders a 2px offscreen iframe; `&pauseinvisible` on the URL
 * pauses director-side media decoding.
 */
export function PresenceObserver({ url, onCounts }: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const onCountsRef = useRef(onCounts);
  useEffect(() => {
    onCountsRef.current = onCounts;
  }, [onCounts]);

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
