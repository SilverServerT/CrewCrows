import type { Channel } from "../config";

type Props = {
  channel: Channel | null;
  micMuted: boolean;
  camEnabled: boolean;
  connected: boolean;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onLeaveChannel: () => void;
  /** Desktop app only: null hides the pin button. */
  pinned: boolean | null;
  onTogglePin: (() => void) | null;
  /** Desktop app only: null hides the pop-out button. */
  stagePopped: boolean | null;
  onToggleStage: (() => void) | null;
};

export function ControlBar({
  channel,
  micMuted,
  camEnabled,
  connected,
  onToggleMic,
  onToggleCam,
  onLeaveChannel,
  pinned,
  onTogglePin,
  stagePopped,
  onToggleStage,
}: Props) {
  const camAllowed = channel?.mode === "video";

  return (
    <footer className="controls">
      <div className="controls__meta">
        {channel ? (
          <>
            <span
              className="controls__live"
              data-on={connected ? "true" : "false"}
            />
            <span>
              {connected ? "Connected" : "Connecting…"} · {channel.name}
            </span>
          </>
        ) : (
          <span>Pick a channel to connect</span>
        )}
      </div>

      <div className="controls__actions">
        <button
          type="button"
          className={`ctrl ${micMuted ? "ctrl--off" : ""}`}
          onClick={onToggleMic}
          disabled={!channel}
          title={micMuted ? "Unmute mic" : "Mute mic"}
        >
          {micMuted ? "Mic off" : "Mic on"}
        </button>
        <button
          type="button"
          className={`ctrl ${!camEnabled ? "ctrl--off" : ""}`}
          onClick={onToggleCam}
          disabled={!channel || !camAllowed}
          title={
            camAllowed
              ? camEnabled
                ? "Camera off"
                : "Camera on"
              : "Voice-only channel"
          }
        >
          {camAllowed ? (camEnabled ? "Cam on" : "Cam off") : "Voice only"}
        </button>
        {onToggleStage ? (
          <button
            type="button"
            className="ctrl"
            onClick={onToggleStage}
            disabled={!channel}
            title={
              stagePopped
                ? "Dock the stage back into this window"
                : "Pop the stage into a separate always-on-top window"
            }
          >
            {stagePopped ? "Dock stage" : "Pop out"}
          </button>
        ) : null}
        {onTogglePin ? (
          <button
            type="button"
            className={`ctrl ${pinned ? "ctrl--pinned" : ""}`}
            onClick={onTogglePin}
            aria-pressed={pinned ?? false}
            title={
              pinned
                ? "Unpin window (stop staying on top)"
                : "Pin window on top of other apps"
            }
          >
            {pinned ? "Pinned" : "Pin"}
          </button>
        ) : null}
        <button
          type="button"
          className="ctrl ctrl--danger"
          onClick={onLeaveChannel}
          disabled={!channel}
        >
          Leave channel
        </button>
      </div>
    </footer>
  );
}
