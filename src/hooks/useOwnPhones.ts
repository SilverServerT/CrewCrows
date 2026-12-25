import { useEffect, type RefObject } from "react";
import { loadPhoneCodes, replacedPhones } from "../lib/ownPhones";
import type { VdoBridge, VdoPeer } from "../lib/vdo";

/** A page that just woke up can miss a request, so ask until it is gone. */
const RETRY_MS = 3000;

type Options = {
  bridgeRef: RefObject<VdoBridge | null>;
  peers: readonly VdoPeer[];
};

/** Ends the owner's older phone pages once a newer one joined. */
export function useOwnPhones({ bridgeRef, peers }: Options): void {
  useEffect(() => {
    const old = replacedPhones(loadPhoneCodes(), peers);
    if (!old.length) return;
    const end = () => old.forEach((p) => bridgeRef.current?.endPhone(p.uuid, p.key));
    end();
    const timer = window.setInterval(end, RETRY_MS);
    return () => window.clearInterval(timer);
  }, [bridgeRef, peers]);
}
