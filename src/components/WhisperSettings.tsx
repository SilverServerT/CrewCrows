import { useState, type FormEvent } from "react";
import {
  DEFAULT_WHISPER_ENDPOINT,
  validateWhisperSettings,
  validateWhisperToken,
  type WhisperSettings,
} from "../lib/whisper";

type Props = {
  settings: WhisperSettings;
  token: string;
  /** Persist (settings, token); returns an error string or null. */
  onSave: (settings: WhisperSettings, token: string) => string | null;
};

/**
 * Opt-in whisper playback settings. The token is stored in its own
 * localStorage key by the parent — it is never part of Connections
 * entries/exports and never sent anywhere except the endpoint the
 * user typed here.
 */
export function WhisperSettings({ settings, token, onSave }: Props) {
  const [enabled, setEnabled] = useState(settings.enabled);
  const [endpoint, setEndpoint] = useState(settings.endpoint);
  const [tokenDraft, setTokenDraft] = useState(token);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const checked = validateWhisperSettings({ enabled, endpoint });
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    let tokenValue = tokenDraft;
    if (checked.value.enabled) {
      const checkedToken = validateWhisperToken(tokenDraft);
      if (!checkedToken.ok) {
        setError(checkedToken.error);
        return;
      }
      tokenValue = checkedToken.value;
    }
    const saveError = onSave(checked.value, tokenValue);
    if (saveError) {
      setError(saveError);
      return;
    }
    setError(null);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1600);
  }

  return (
    <form className="connections__form" onSubmit={onSubmit}>
      <p className="connections__hint">
        Hear addressed whispers from your bots in any channel. Off by
        default; nothing is contacted while it’s off. The token is
        stored only on this device, separately from Connections.
      </p>
      <label className="audio-filter">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        <span>Enable whisper playback</span>
      </label>
      <label className="field">
        <span>Whisper endpoint</span>
        <input
          value={endpoint}
          onChange={(e) => setEndpoint(e.target.value)}
          placeholder={DEFAULT_WHISPER_ENDPOINT}
          aria-label="Whisper endpoint URL"
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      <label className="field">
        <span>Device token</span>
        <input
          type="password"
          value={tokenDraft}
          onChange={(e) => setTokenDraft(e.target.value)}
          placeholder="Issued by the bridge CLI on your machine"
          aria-label="Whisper device token"
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      {error ? (
        <p className="gate__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="room-create__row">
        <button type="submit" className="btn btn--primary room-create__btn">
          {saved ? "Saved!" : "Save whisper settings"}
        </button>
      </div>
    </form>
  );
}
