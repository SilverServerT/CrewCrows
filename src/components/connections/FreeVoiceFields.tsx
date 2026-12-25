import { useCallback, useEffect, useRef, useState } from "react";
import { getDesktop, type FreeVoiceStatus } from "../../lib/desktop";
import { FREE_VOICES, freeVoiceId } from "../../lib/freeVoice";
import type { ConnectionFormController } from "./useConnectionForm";

type Props = {
  controller: ConnectionFormController;
};

const POLL_MS = 500;

/** The download runs in the main process, also when this form is closed. */
function useFreeVoiceDownload() {
  const [status, setStatus] = useState<FreeVoiceStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const downloading = status?.downloading === true;

  const refresh = useCallback(async () => {
    const next = await getDesktop()?.freeVoiceStatus?.().catch(() => null);
    if (next) setStatus(next);
  }, []);

  useEffect(() => {
    // First look, then follow a running download.
    const first = window.setTimeout(() => void refresh(), 0);
    const timer = downloading
      ? window.setInterval(() => void refresh(), POLL_MS)
      : undefined;
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [downloading, refresh]);

  const download = async () => {
    setError(null);
    setStatus({ installed: false, downloading: true, percent: 0 });
    try {
      const result = await getDesktop()?.freeVoiceDownload?.();
      if (result && !result.ok) setError(result.error);
    } catch {
      setError("The voice couldn't be downloaded. Try again.");
    }
    await refresh();
  };

  return { status, error, download };
}

export function FreeVoiceFields({ controller }: Props) {
  const { model, setModel, modelTouchedRef } = controller;
  const { status, error, download } = useFreeVoiceDownload();
  const sectionRef = useRef<HTMLElement>(null);
  // The provider chooser above is long: show what comes after picking.
  useEffect(() => {
    sectionRef.current?.scrollIntoView({ block: "center" });
  }, []);
  const desktop = Boolean(getDesktop()?.freeVoiceDownload);

  return (
    <section
      ref={sectionRef}
      className="connections__step"
      aria-label="Free voice settings"
    >
      <div className="connections__step-body">
        <p className="connections__note">
          Reads messages and whispers aloud in English. It is free and runs on
          this computer, so the text it speaks isn’t sent anywhere to make the
          sound. While this is on, it is used instead of ElevenLabs.
        </p>
        {desktop ? null : (
          <p className="connections__note" role="note">
            The free voice needs the CrewCrows desktop app.
          </p>
        )}
        <div className="field">
          <span>Voice files (one download of 67 MB from Hugging Face)</span>
          <div className="connections__row-inline">
            {status?.installed ? null : (
              <button
                type="button"
                className="btn btn--ghost connections__btn"
                disabled={!desktop || status?.downloading === true}
                onClick={() => void download()}
              >
                {status?.downloading ? "Downloading…" : "Download"}
              </button>
            )}
            <span className="connections__inline-status" role="status">
              {status?.installed
                ? "Downloaded"
                : status?.downloading
                  ? `${status.percent}%`
                  : "Not downloaded yet"}
            </span>
          </div>
          {error ? (
            <p className="gate__error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <label className="field">
          <span>Voice (press Test connection to hear it)</span>
          <select
            className="mic-select"
            aria-label="Voice"
            value={freeVoiceId(model)}
            onChange={(e) => {
              modelTouchedRef.current = true;
              setModel(e.target.value);
            }}
          >
            {FREE_VOICES.map((voice) => (
              <option key={voice.id} value={voice.id}>
                {voice.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </section>
  );
}
