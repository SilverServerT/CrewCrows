import { memo } from "react";
import activeCrow from "../assets/brand/status-active.webp";
import afkCrow from "../assets/brand/status-afk.webp";
import camOffCrow from "../assets/brand/status-cam-off.webp";
import camOnCrow from "../assets/brand/status-cam-on.webp";
import mutedCrow from "../assets/brand/status-muted.webp";
import offlineCrow from "../assets/brand/status-offline.webp";
import onlineCrow from "../assets/brand/status-online.webp";
import silentCrow from "../assets/brand/status-silent.webp";
import typingCrow from "../assets/brand/status-typing.webp";
import unmutedCrow from "../assets/brand/status-unmuted.webp";
import voiceCrow from "../assets/brand/status-voice.webp";

const IMAGES = {
  voice: voiceCrow,
  afk: afkCrow,
  typing: typingCrow,
  muted: mutedCrow,
  online: onlineCrow,
  offline: offlineCrow,
  camOn: camOnCrow,
  camOff: camOffCrow,
  unmuted: unmutedCrow,
  silent: silentCrow,
  active: activeCrow,
} as const;

export type CrowBadgeKind = keyof typeof IMAGES;

/**
 * Small decorative crow status badge. Always paired with real text in
 * the UI — never the sole indicator of state.
 */
export const CrowBadge = memo(function CrowBadge({
  kind,
  size = 18,
}: {
  kind: CrowBadgeKind;
  size?: number;
}) {
  return (
    <img
      className="crow-badge"
      src={IMAGES[kind]}
      alt=""
      aria-hidden
      width={size}
      height={size}
      draggable={false}
    />
  );
});
