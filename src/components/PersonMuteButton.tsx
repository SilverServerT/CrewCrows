import type { MouseEvent } from "react";

/** Your own mic, or null where no mic is possible (idle rooms). */
export type SelfMic = { muted: boolean; onToggle: () => void } | null;

const GLYPH = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

const SLASH = "m4 3.5 16 17";

type Props = {
  label: string;
  title: string;
  muted: boolean;
  glyph: "speaker" | "mic";
  onToggle: () => void;
  onContextMenu?: (e: MouseEvent) => void;
};

function MuteButton({ label, title, muted, glyph, onToggle, onContextMenu }: Props) {
  return (
    <button
      type="button"
      className={`person-mute${muted ? " person-mute--on" : ""}`}
      aria-label={label}
      aria-pressed={muted}
      title={title}
      onClick={onToggle}
      onContextMenu={onContextMenu}
    >
      <svg {...GLYPH}>
        {glyph === "speaker" ? (
          <>
            <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5Z" />
            {muted ? null : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />}
          </>
        ) : (
          <>
            <rect x="9" y="3.5" width="6" height="11" rx="3" />
            <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" />
          </>
        )}
        {muted ? <path d={SLASH} /> : null}
      </svg>
    </button>
  );
}

/** Mutes one person on this device only; they are not told. */
export function PeerMuteButton({
  name,
  muted,
  onToggle,
  onOpenVolume,
}: {
  name: string;
  muted: boolean;
  onToggle: (name: string) => void;
  onOpenVolume?: (name: string, x: number, y: number) => void;
}) {
  return (
    <MuteButton
      label={`${muted ? "Unmute" : "Mute"} ${name} for me`}
      title={muted ? "Muted for you. Click to hear them" : "Mute for me"}
      muted={muted}
      glyph="speaker"
      onToggle={() => onToggle(name)}
      onContextMenu={
        onOpenVolume
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenVolume(name, e.clientX, e.clientY);
            }
          : undefined
      }
    />
  );
}

/** Same as the mic button in the control bar. */
export function SelfMicButton({ mic }: { mic: NonNullable<SelfMic> }) {
  const label = mic.muted ? "Unmute your mic" : "Mute your mic";
  return (
    <MuteButton
      label={label}
      title={label}
      muted={mic.muted}
      glyph="mic"
      onToggle={mic.onToggle}
    />
  );
}
