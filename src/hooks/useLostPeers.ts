import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
  lostSince,
  updateLinks,
  type LinkMap,
  type LinkSample,
} from "../lib/linkHealth";
import type { VdoBridge } from "../lib/vdo";

const POLL_MS = 1000;

type Options = {
  bridgeRef: RefObject<VdoBridge | null>;
  /** Only while camera pictures are on screen in this window. */
  active: boolean;
};

/** Streams that dropped, by ID, with the moment their last picture came in. */
export function useLostPeers({ bridgeRef, active }: Options) {
  const [lost, setLost] = useState<Record<string, number>>({});
  const linksRef = useRef<LinkMap>({});
  const cameraOffRef = useRef<ReadonlySet<string>>(new Set());

  const receiveLinks = useCallback((samples: Record<string, LinkSample>) => {
    // Our own network is down: everyone goes silent and nobody left.
    if (!navigator.onLine) {
      linksRef.current = {};
      return;
    }
    linksRef.current = updateLinks(
      linksRef.current,
      samples,
      Date.now(),
      cameraOffRef.current,
    );
    const next = lostSince(linksRef.current);
    setLost((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, []);

  const receiveCameraOff = useCallback((streamID: string, off: boolean) => {
    const next = new Set(cameraOffRef.current);
    if (off) next.add(streamID);
    else next.delete(streamID);
    cameraOffRef.current = next;
  }, []);

  const resetLinks = useCallback(() => {
    linksRef.current = {};
    cameraOffRef.current = new Set();
    setLost((prev) => (Object.keys(prev).length ? {} : prev));
  }, []);

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(
      () => bridgeRef.current?.requestLinkStats(),
      POLL_MS,
    );
    return () => {
      window.clearInterval(timer);
      resetLinks();
    };
  }, [active, bridgeRef, resetLinks]);

  return { lost, receiveLinks, receiveCameraOff };
}
