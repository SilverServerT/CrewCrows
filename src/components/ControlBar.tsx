import type { Channel } from "../config";

type Props = {
  channel: Channel | null;
  micMuted: boolean;
  camEnabled: boolean;
  connected: boolean;
  /** Microphone track published at all (chat-first joins start false). */
  micEnabled: boolean;
  /** False while waiting in the lobby for the room code. */
  admitted: boolean;
  /** Own microphone loudness 0..1 for the input meter, null when unknown. */
  selfLevel: number | null;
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
  micEnabled,
  admitted,
  selfLevel,
  onToggleMic,
  onToggleCam,
  onLeaveChannel,
  pinned,
  onTogglePin,
  stagePopped,
  onToggleStage,
}: Props) {
  const camAllowed = channel?.mode === "video";
  const volPct =
    selfLevel === null
      ? 0
      : Math.max(0, Math.min(100, Math.round(selfLevel * 100)));
  const volSpeaking = selfLevel !== null && selfLevel > 0.08;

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
            <span
              className={`volmeter${volSpeaking ? " volmeter--speaking" : ""}${micMuted ? " volmeter--muted" : ""}`}
              role="meter"
              aria-label="Microphone volume"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={volPct}
              title={
                micMuted
                  ? "Microphone muted"
                  : `Mic volume ${volPct}%`
              }
            >
              <i style={{ width: `${volPct}%` }} />
            </span>
          </>
        ) : (
          <span>Pick a channel to connect</span>
        )}
      </div>

      <div className="controls__actions">
        <button
          type="button"
          className={`ctrl ${!micEnabled || micMuted ? "ctrl--off" : ""}`}
          onClick={onToggleMic}
          disabled={!channel || channel.mode === "idle" || !admitted}
          title={
            channel?.mode === "idle"
              ? "Idle channel — no microphone"
              : !admitted
                ? "Waiting to be let in"
                : !micEnabled
                  ? "Turn microphone on"
                  : micMuted
                    ? "Unmute mic"
                    : "Mute mic"
          }
        >
          {micEnabled && !micMuted ? "Mic on" : "Mic off"}
        </button>
        <button
          type="button"
          className={`ctrl ${!camEnabled ? "ctrl--off" : ""}`}
          onClick={onToggleCam}
          disabled={!channel || !camAllowed || !admitted}
          title={
            channel && !admitted
              ? "Waiting to be let in"
              : camAllowed
                ? camEnabled
                  ? "Camera off"
                  : "Camera on"
                : channel?.mode === "idle"
                  ? "Idle channel — no camera"
                  : "Voice-only channel"
          }
        >
          {camAllowed
            ? camEnabled
              ? "Cam on"
              : "Cam off"
            : channel?.mode === "idle"
              ? "Idle"
              : "Voice only"}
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
