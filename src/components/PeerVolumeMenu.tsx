import type { PeerVolumeMenuState } from "../hooks/usePeerVolumes";
import {
  effectivePeerVolume,
  peerVolumePrefFor,
  type PeerVolumePref,
  type PeerVolumesMap,
} from "../lib/peerVolumes";

type Props = {
  menu: PeerVolumeMenuState;
  peerVolumes: PeerVolumesMap;
  onChange: (name: string, patch: Partial<PeerVolumePref>) => void;
  onClose: () => void;
};

/** Small popup to set how loud one person is on this device. */
export function PeerVolumeMenu({ menu, peerVolumes, onChange, onClose }: Props) {
  const pref = peerVolumePrefFor(peerVolumes, menu.name);
  const pct = Math.round(effectivePeerVolume(pref) * 100);
  return (
    <div
      className="peer-volume-menu"
      role="dialog"
      aria-label={`Volume for ${menu.name}`}
      style={{ left: menu.x, top: menu.y }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="peer-volume-menu__head">
        <strong>{menu.name}</strong>
        <button
          type="button"
          className="peer-volume-menu__close"
          aria-label="Close volume menu"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <label className="peer-volume-menu__slider">
        <span>Volume</span>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={pct}
          aria-label={`Volume for ${menu.name}`}
          onChange={(e) => {
            const val = Number(e.target.value);
            if (val === 0) {
              onChange(menu.name, { muted: true });
            } else {
              onChange(menu.name, {
                volume: val / 100,
                muted: false,
              });
            }
          }}
        />
        <span>{pct}%</span>
      </label>
      <div className="peer-volume-menu__actions">
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() =>
            onChange(menu.name, {
              muted: !pref.muted,
            })
          }
        >
          {pref.muted ? "Unmute for me" : "Mute for me"}
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() =>
            onChange(menu.name, {
              volume: 1,
              muted: false,
            })
          }
        >
          Reset
        </button>
      </div>
    </div>
  );
}
