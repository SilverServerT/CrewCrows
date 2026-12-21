import afkCrow from "../assets/brand/status-afk.webp";
import mutedCrow from "../assets/brand/status-muted.webp";
import typingCrow from "../assets/brand/status-typing.webp";
import voiceCrow from "../assets/brand/status-voice.webp";

const IMAGES = {
  voice: voiceCrow,
  afk: afkCrow,
  typing: typingCrow,
  muted: mutedCrow,
} as const;

export type CrowBadgeKind = keyof typeof IMAGES;

/**
 * Small decorative crow status badge. Always paired with real text in
 * the UI — never the sole indicator of state.
 */
export function CrowBadge({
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
}
