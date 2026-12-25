import { useEffect, useState, type RefObject } from "react";
import { createPictureRetry } from "../lib/pictureRetry";
import type { VdoBridge, VdoPeer } from "../lib/vdo";

const CHECK_MS = 1000;

/** Gets the picture of someone who is back after a long dropout sooner. */
export function usePictureRetry(
  bridgeRef: RefObject<VdoBridge | null>,
  peers: readonly VdoPeer[],
): void {
  const [retry] = useState(() => createPictureRetry());
  useEffect(() => {
    const check = () => {
      for (const streamID of retry.due(peers)) bridgeRef.current?.watchAgain(streamID);
    };
    check();
    if (!retry.waiting()) return;
    const timer = window.setInterval(check, CHECK_MS);
    return () => window.clearInterval(timer);
  }, [bridgeRef, peers, retry]);
}
