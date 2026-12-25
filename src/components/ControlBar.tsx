import { useSyncExternalStore } from "react";
import { ownLevel, type LevelStore } from "../lib/levels";
import type { VdoPeer } from "../lib/vdo";
import type { Channel } from "../config";
import { useSpeakingHold } from "../hooks/useSpeakingHold";
import { CrowBadge } from "./CrowBadge";

type Props = {
  channel: Channel | null;
  micMuted: boolean;
  camEnabled: boolean;
  connected: boolean;
  /** Microphone track published at all (chat-first joins start false). */
  micEnabled: boolean;
  /** Own microphone loudness 0..1 for the input meter, null when unknown. */
  levelStore: LevelStore;
  selfLevelId: string | null;
  levelPeers: VdoPeer[];
  /** Incoming call audio (speaker/headphones) is muted. */
  speakerMuted: boolean;
  onToggleMic: () => void;
  onToggleSpeaker: () => void;
  onToggleCam: () => void;
  onLeaveChannel: () => void;
  /** Desktop app only: null hides the pin button. */
  pinned: boolean | null;
  onTogglePin: (() => void) | null;
  /** Desktop app only: null hides the pop-out button. */
  stagePopped: boolean | null;
  onToggleStage: (() => void) | null;
  /** Share a screen/window into the channel (VDO screenshare guest); null hides. */
  onShareWindow: (() => void) | null;
  /** Whether we believe our screen/window share is currently announced. */
  screenSharing: boolean;
  /** OBS Virtual Camera fallback (publishes a captured window as camera). */
  onToggleObsShare?: (() => void) | null;
  /** True while camera is publishing the OBS Virtual Camera. */
  obsCamSharing?: boolean;
  /** Visible recovery action while a connection is stuck on "Connecting…". */
  onRetryConnect?: (() => void) | null;
};

export function ControlBar({
  channel,
  micMuted,
  camEnabled,
  connected,
  micEnabled,
  levelStore,
  selfLevelId,
  levelPeers,
  speakerMuted,
  onToggleMic,
  onToggleSpeaker,
  onToggleCam,
  onLeaveChannel,
  pinned,
  onTogglePin,
  stagePopped,
  onToggleStage,
  onShareWindow,
  screenSharing,
  onToggleObsShare,
  obsCamSharing = false,
  onRetryConnect = null,
}: Props) {
  const camAllowed = channel?.mode === "video" || channel?.mode === "voice";
  const afk = channel?.mode === "idle";
  const selfLevel = useSyncExternalStore(levelStore.subscribe, () =>
    ownLevel(levelStore.get(), selfLevelId, levelPeers),
  );
  const volPct =
    selfLevel === null
      ? 0
      : Math.max(0, Math.min(100, Math.round(selfLevel * 100)));
  const volSpeaking = useSpeakingHold(selfLevel !== null && selfLevel > 0.08);

  return (
    <footer className="controls">
      <div className="controls__meta">
        {channel ? (
          <>
            <span
              className="controls__live"
              data-on={connected ? "true" : "false"}
            />
            {connected ? (
              <CrowBadge kind="online" size={18} />
            ) : (
              <CrowBadge kind="offline" size={18} />
            )}
            <span>
              {connected ? "Connected" : "Connecting…"} · {channel.name}
            </span>
            {!connected && onRetryConnect ? (
              <button
                type="button"
                className="ctrl ctrl--retry"
                onClick={onRetryConnect}
                title="Reload the stage and try connecting again"
              >
                Retry
              </button>
            ) : null}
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
              <i style={{ transform: `scaleX(${volPct / 100})` }} />
            </span>
          </>
        ) : (
          <span>Pick a channel to connect</span>
        )}
      </div>

      <div className="controls__actions">
        <button
          type="button"
          className={`ctrl ctrl--icon ${!micEnabled || micMuted ? "ctrl--off" : ""}${micEnabled && !micMuted ? " ctrl--live" : ""}${volSpeaking ? " ctrl--speaking" : ""}`}
          onClick={onToggleMic}
          disabled={!channel || channel.mode === "idle"}
          aria-label={
            !micEnabled
              ? "Turn microphone on"
              : micMuted
                ? "Unmute microphone"
                : "Mute microphone"
          }
          aria-pressed={micEnabled && !micMuted}
          data-tooltip={
            channel?.mode === "idle"
              ? "Idle channel — no microphone"
              : !micEnabled
                ? "Turn microphone on"
                : micMuted
                  ? "Unmute mic"
                  : "Mute mic"
          }
        >
          {!micEnabled ? (
            <CrowBadge kind="muted" size={32} />
          ) : micMuted ? (
            <CrowBadge kind="silent" size={32} />
          ) : volSpeaking ? (
            <CrowBadge kind="active" size={32} />
          ) : (
            <CrowBadge kind="unmuted" size={32} />
          )}
        </button>
        <button
          type="button"
          className={`ctrl ctrl--icon ${speakerMuted ? "ctrl--off" : ""}`}
          onClick={onToggleSpeaker}
          disabled={!channel || channel.mode === "idle"}
          aria-label={
            channel?.mode === "idle"
              ? "Idle channel — no audio"
              : speakerMuted
                ? "Turn headphones on"
                : "Turn headphones off"
          }
          aria-pressed={!speakerMuted}
          data-tooltip={
            channel?.mode === "idle"
              ? "Idle channel — no audio"
              : speakerMuted
                ? "Headphones off — click to hear the room"
                : "Headphones on — click to mute incoming audio"
          }
        >
          <svg
            className="ctrl__glyph"
            aria-hidden="true"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
            <path d="M4 13.5h2.2A1.8 1.8 0 0 1 8 15.3v2.4A1.8 1.8 0 0 1 6.2 19.5H4.8A1.3 1.3 0 0 1 3.5 18.2v-3.4A1.3 1.3 0 0 1 4 13.5Z" />
            <path d="M20 13.5h-2.2a1.8 1.8 0 0 0-1.8 1.8v2.4a1.8 1.8 0 0 0 1.8 1.8h1.4a1.3 1.3 0 0 0 1.3-1.3v-3.4a1.3 1.3 0 0 0-.5-1.3Z" />
            {speakerMuted ? <path d="m4 3.5 16 17" /> : null}
          </svg>
        </button>
        <button
          type="button"
          className={`ctrl ctrl--icon ${!camEnabled ? "ctrl--off" : ""}`}
          onClick={onToggleCam}
          disabled={!channel || !camAllowed}
          aria-label={
            channel?.mode === "idle"
              ? "Idle channel — no camera"
              : camEnabled
                ? "Camera off"
                : "Camera on"
          }
          aria-pressed={camEnabled}
          data-tooltip={
            channel?.mode === "idle"
              ? "Idle channel — no camera"
              : camEnabled
                ? "Camera off"
                : "Camera on"
          }
        >
          {channel?.mode === "idle" ? (
            <CrowBadge kind="afk" size={32} />
          ) : camEnabled ? (
            <CrowBadge kind="camOn" size={32} />
          ) : (
            <CrowBadge kind="camOff" size={32} />
          )}
        </button>
        {onToggleStage ? (
          <button
            type="button"
            className="ctrl"
            onClick={onToggleStage}
            disabled={!channel}
            aria-pressed={stagePopped ?? false}
            title={
              stagePopped
                ? "Dock the stage back into this window"
                : "Pop the stage into a separate always-on-top window"
            }
          >
            {stagePopped ? "Dock stage" : "Pop out"}
          </button>
        ) : null}
        {onShareWindow ? (
          <button
            type="button"
            className={`ctrl ${screenSharing ? "ctrl--pinned" : ""}`}
            onClick={onShareWindow}
            disabled={!channel || afk}
            aria-pressed={screenSharing}
            title={
              afk
                ? "No screen sharing in an AFK channel"
                : screenSharing
                ? "Stop sharing your screen (ends the screen-share guest)"
                : "Share a screen or window live into this channel (you pick the source)"
            }
          >
            {screenSharing ? "Stop sharing" : "Share window"}
          </button>
        ) : null}
        {onToggleObsShare ? (
          <button
            type="button"
            className={`ctrl ${obsCamSharing ? "ctrl--pinned" : ""}`}
            onClick={onToggleObsShare}
            disabled={!channel || afk}
            aria-pressed={obsCamSharing}
            title={
              afk
                ? "No screen sharing in an AFK channel"
                : obsCamSharing
                ? "Stop OBS screen share (turns camera off and restores your camera)"
                : "Share a screen via OBS Virtual Camera fallback — in OBS add Window Capture and Start Virtual Camera; publishes as a separate screen stream without changing your camera"
            }
          >
            {obsCamSharing ? "OBS sharing" : "Share via OBS"}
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
