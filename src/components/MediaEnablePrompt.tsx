type Props = {
  channelName: string;
  mode: "voice" | "video";
  micEnabled: boolean;
  camEnabled: boolean;
  onEnableMic: () => void;
  onEnableCam: () => void;
  onDismiss: () => void;
};

export function MediaEnablePrompt({
  channelName,
  mode,
  micEnabled,
  camEnabled,
  onEnableMic,
  onEnableCam,
  onDismiss,
}: Props) {
  const showMic = !micEnabled;
  const showCam = mode === "video" && !camEnabled;

  return (
    <div
      className="media-prompt"
      role="dialog"
      aria-label="Turn on microphone or camera"
    >
      <div className="media-prompt__head">
        <h2 className="media-prompt__title">Microphone &amp; camera</h2>
        <button
          type="button"
          className="media-prompt__close"
          aria-label="Close"
          onClick={onDismiss}
        >
          ×
        </button>
      </div>
      <p className="media-prompt__body">
        Both start off for privacy. Want to turn on your mic or camera for{" "}
        <strong>{channelName}</strong>?
      </p>
      <div className="media-prompt__actions">
        {showMic && (
          <button
            type="button"
            className="btn btn--primary"
            onClick={onEnableMic}
          >
            Turn on mic
          </button>
        )}
        {showCam && (
          <button
            type="button"
            className="btn btn--primary"
            onClick={onEnableCam}
          >
            Turn on camera
          </button>
        )}
        <button
          type="button"
          className="btn btn--ghost"
          onClick={onDismiss}
        >
          Keep everything off
        </button>
      </div>
    </div>
  );
}
