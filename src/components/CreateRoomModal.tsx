import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { Channel, ChannelMode, ChannelPreset } from "../config";
import { handleDialogKey } from "../lib/dialogKeys";
import {
  ROOM_PRESETS,
  createRoomFromPreset,
  isChannelPreset,
  type RoomPresetId,
} from "../lib/roomPresets";

type Props = {
  onClose: () => void;
  channels: Channel[];
  onCreateRoom: (name: string, mode: ChannelMode, preset?: ChannelPreset) => void;
};

// The custom choice is the form itself, so it gets no card.
const PRESET_CARDS = ROOM_PRESETS.filter((preset) => isChannelPreset(preset.id));

/** "New room" window. Mounted only while open, so the form starts empty. */
export function CreateRoomModal({ onClose, channels, onCreateRoom }: Props) {
  const popupRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [roomName, setRoomName] = useState("");
  const [roomMode, setRoomMode] = useState<ChannelMode>("video");

  // Only on open: a re-render must not pull focus away from what is in use.
  useEffect(() => {
    nameRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) =>
      handleDialogKey(e, popupRef.current, onClose);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function submitRoom(e: FormEvent) {
    e.preventDefault();
    const name = roomName.trim();
    if (!name) return;
    onCreateRoom(name, roomMode);
    onClose();
  }

  function createPresetRoom(presetId: RoomPresetId) {
    const draft = createRoomFromPreset(presetId, channels);
    if (!draft) return;
    onCreateRoom(draft.name, draft.mode, draft.preset);
    onClose();
  }

  return createPortal(
    <>
      <div className="settings-backdrop" onClick={onClose} aria-hidden />
      <div
        ref={popupRef}
        tabIndex={-1}
        className="settings-popup create-room-popup"
        role="dialog"
        aria-modal="true"
        aria-label="New room"
      >
        <div className="settings-head">
          <h2 className="settings-title">New room</h2>
          <button
            type="button"
            className="btn btn--ghost settings-close"
            aria-label="Close new room"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="server-settings-body">
          <div className="room-presets" role="group" aria-label="Room presets">
            {PRESET_CARDS.map((preset) => {
              const disabled = Boolean(preset.disabled);
              const reasonId = `room-preset-reason-${preset.id}`;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-preset={preset.id}
                  className="room-preset"
                  disabled={disabled}
                  aria-disabled={disabled || undefined}
                  aria-describedby={disabled ? reasonId : undefined}
                  title={disabled ? preset.disabledReason : preset.description}
                  onClick={() => createPresetRoom(preset.id)}
                >
                  <span className="room-preset__icon" aria-hidden>
                    {preset.icon}
                  </span>
                  <span className="room-preset__top">
                    <span className="room-preset__label">{preset.label}</span>
                    {disabled ? (
                      <span className="room-preset__soon">Soon</span>
                    ) : null}
                  </span>
                  <span
                    id={disabled ? reasonId : undefined}
                    className="room-preset__desc"
                  >
                    {disabled ? preset.disabledReason : preset.description}
                  </span>
                </button>
              );
            })}
          </div>

          <form
            className="room-create server-settings-section"
            onSubmit={submitRoom}
          >
            <h3>Custom room</h3>
            <div className="create-room-fields">
              <input
                ref={nameRef}
                className="mic-select"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="Room name"
                maxLength={40}
                aria-label="Room name"
              />
              <select
                className="mic-select"
                value={roomMode}
                onChange={(e) => setRoomMode(e.target.value as ChannelMode)}
                aria-label="Room type"
              >
                <option value="video">Video</option>
                <option value="voice">Voice</option>
                <option value="idle">Idle (chat only)</option>
                <option value="code">Code (live preview)</option>
              </select>
            </div>
            <div className="room-create__row">
              <button
                type="submit"
                className="btn btn--primary room-create__btn"
                disabled={!roomName.trim()}
              >
                Create
              </button>
              <button
                type="button"
                className="btn btn--ghost room-create__btn"
                onClick={onClose}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      </div>
    </>,
    document.body,
  );
}
