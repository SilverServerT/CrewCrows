import type { ScreenSource } from "../lib/desktop";

/**
 * Consented screenshot picker: shown only after the user clicks
 * "Screen" in the composer. Lists screen/window thumbnails from
 * Electron's desktopCapturer (via the narrow preload bridge); picking
 * one captures and shares that source — nothing is captured without
 * this explicit click. Presentational only.
 */
export function ScreenSharePicker({
  sources,
  loading,
  error,
  onPick,
  onClose,
}: {
  sources: ScreenSource[];
  loading: boolean;
  error: string | null;
  onPick: (sourceId: string) => void;
  onClose: () => void;
}) {
  return (
    <div
      className="screen-picker__backdrop"
      role="dialog"
      aria-label="Share a screenshot"
      onClick={onClose}
    >
      <div
        className="screen-picker"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="screen-picker__head">
          <h3>Share a screenshot</h3>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={onClose}
            aria-label="Cancel screenshot sharing"
          >
            ×
          </button>
        </div>
        <p className="screen-picker__note">
          Pick a screen or window. Only the one you pick is captured and
          sent to this channel — nothing is shared automatically.
        </p>
        {loading ? <p className="screen-picker__note">Listing sources…</p> : null}
        {error ? <p className="screen-picker__error">{error}</p> : null}
        {!loading && !error && sources.length === 0 ? (
          <p className="screen-picker__note">No screens or windows found.</p>
        ) : null}
        <div className="screen-picker__grid">
          {sources.map((source) => (
            <button
              key={source.id}
              type="button"
              className="screen-picker__item"
              onClick={() => onPick(source.id)}
              title={`Share ${source.name}`}
            >
              {source.thumbnail ? (
                <img src={source.thumbnail} alt="" />
              ) : (
                <span className="screen-picker__thumb-empty" aria-hidden />
              )}
              <span className="screen-picker__name">{source.name}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
