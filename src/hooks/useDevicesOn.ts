import { useLayoutEffect } from "react";
import type { CrewDesktop } from "../lib/desktop";

/**
 * Tells the desktop side which devices are on in Crew. It refuses the call page
 * every other one (`electron/mediaPermissions.cjs`). A layout effect, because
 * the same render gives the call page the address that opens the device.
 */
export function useDevicesOn(
  desktop: CrewDesktop | null,
  mic: boolean,
  camera: boolean,
): void {
  useLayoutEffect(() => {
    desktop?.setDevicesOn?.({ mic, camera }).catch((err: unknown) => {
      console.error("[media] could not pass on which devices are on", err);
    });
  }, [desktop, mic, camera]);
}
