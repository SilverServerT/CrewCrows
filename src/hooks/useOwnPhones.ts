import { useEffect, useRef, type RefObject } from "react";
import { phoneKey, rankPhones, replacedPhones, type PhoneRanks } from "../lib/ownPhones";
import type { VdoBridge, VdoPeer } from "../lib/vdo";

/** A page that just woke up can miss a request, so ask until it is gone. */
const RETRY_MS = 3000;

type Options = {
  bridgeRef: RefObject<VdoBridge | null>;
  peers: readonly VdoPeer[];
  displayName: string;
};

/** Ends the owner's older phone pages once a newer one joined. */
export function useOwnPhones({ bridgeRef, peers, displayName }: Options): void {
  const ranksRef = useRef<PhoneRanks>({});
  useEffect(() => {
    ranksRef.current = rankPhones(ranksRef.current, peers, displayName);
    const old = replacedPhones(ranksRef.current, peers, displayName);
    if (!old.length) return;
    const end = () => old.forEach((p) => bridgeRef.current?.endPhone(p.uuid, phoneKey()));
    end();
    const timer = window.setInterval(end, RETRY_MS);
    return () => window.clearInterval(timer);
  }, [bridgeRef, peers, displayName]);
}
