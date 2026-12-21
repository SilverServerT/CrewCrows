import { useEffect, useRef, type RefObject } from "react";
import { config } from "../config";
import {
  parseChatLabel,
  parsePresenceCounts,
  parsePresenceGuests,
  type PresenceGuest,
} from "../lib/vdo";

type Props = {
  url: string;
  onCounts: (counts: Record<string, number>) => void;
  onGuests?: (guests: PresenceGuest[]) => void;
  /** Chat messages the director receives from lobby guests. */
  onDirectorChat?: (msg: { text: string; from: string }) => void;
  /** Ref the parent uses to send director commands into this iframe. */
  controlRef?: RefObject<((msg: Record<string, unknown>) => void) | null>;
};

/**
 * Hidden director iframe that polls VDO `getDetails` for per-room guest
 * counts. Renders a 2px offscreen iframe; `&pauseinvisible` on the URL
 * pauses director-side media decoding.
 */
export function PresenceObserver({
  url,
  onCounts,
  onGuests,
  onDirectorChat,
  controlRef,
}: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const onCountsRef = useRef(onCounts);
  const onGuestsRef = useRef(onGuests);
  const onDirectorChatRef = useRef(onDirectorChat);
  useEffect(() => {
    onCountsRef.current = onCounts;
    onGuestsRef.current = onGuests;
    onDirectorChatRef.current = onDirectorChat;
  }, [onCounts, onGuests, onDirectorChat]);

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
      const chat = payload.chat as { msg?: unknown; label?: unknown } | undefined;
      if (chat && typeof chat.msg === "string" && chat.msg) {
        onDirectorChatRef.current?.({
          text: chat.msg,
          from: parseChatLabel(chat.label) ?? "",
        });
        return;
      }
      if (payload.cib === "crew-presence") {
        onCountsRef.current(parsePresenceCounts(payload));
        onGuestsRef.current?.(parsePresenceGuests(payload));
      } else if (String(payload.action ?? "").includes("guest")) {
        schedule();
      }
    };

    window.addEventListener("message", onMessage);
    if (controlRef) {
      controlRef.current = (msg) => {
        frame.contentWindow?.postMessage(msg, config.vdoOrigin);
      };
    }
    const interval = window.setInterval(refresh, 8000);
    refresh();
    return () => {
      window.removeEventListener("message", onMessage);
      window.clearInterval(interval);
      if (controlRef) controlRef.current = null;
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
    };
  }, [url, controlRef]);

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
