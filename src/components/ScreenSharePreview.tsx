export type ScreenSharePreviewInfo = {
  label: string;
  url: string;
  own: boolean;
};

type Props = {
  preview: ScreenSharePreviewInfo | null | undefined;
  onPopOutScreen?: (() => void) | null;
};

export function ScreenSharePreview({ preview, onPopOutScreen }: Props) {
  if (!preview) return null;
  return (
    <div className="chat__screenshare" aria-label="Screen share preview">
      <div className="chat__screenshare-head">
        <span className="chat__screenshare-title">
          Screen share · {preview.label}
          {preview.own ? " (you)" : ""}
        </span>
        {onPopOutScreen ? (
          <button
            type="button"
            className="btn btn--ghost chat__screenshare-popout"
            onClick={onPopOutScreen}
            title="Open this screen share in its own larger window"
          >
            Pop out
          </button>
        ) : null}
      </div>
      <div className="chat__screenshare-frame-wrap">
        <iframe
          key={preview.url}
          className="chat__screenshare-frame"
          src={preview.url}
          title={`Screen share · ${preview.label}`}
          allow="autoplay;fullscreen"
        />
      </div>
    </div>
  );
}
