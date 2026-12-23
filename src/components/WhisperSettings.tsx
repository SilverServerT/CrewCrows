import { useEffect, useState, type FormEvent } from "react";
import {
  getDesktop,
  type WhisperIntakeStatus,
} from "../lib/desktop";

/**
 * Owner-only LAN whisper intake settings. External agents (e.g. the OpenCode
 * CLI on Home Assistant) POST short text whispers with the device token;
 * Crew synthesizes and plays them locally with the owner's ElevenLabs TTS
 * connection (or publishes them to the voice room when public is requested).
 */
export function WhisperSettings() {
  const desktop = getDesktop();
  const [status, setStatus] = useState<WhisperIntakeStatus | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [port, setPort] = useState("8900");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    void desktop
      .getWhisperIntake()
      .then((res) => {
        if (!alive) return;
        setStatus(res);
        if (res.ok) {
          setEnabled(res.enabled);
          setPort(String(res.port));
        } else {
          setError(res.error);
        }
      })
      .catch(() => {
        if (alive) setError("Couldn't load whisper intake settings.");
      });
    return () => {
      alive = false;
    };
  }, [desktop]);

  if (!desktop) {
    return (
      <p className="connections__hint">
        Whisper intake is desktop-only (it runs a small LAN endpoint in
        Electron).
      </p>
    );
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    const res = await desktop!.setWhisperIntake({
      enabled,
      port: Number(port),
    });
    setBusy(false);
    setStatus(res);
    if (res.ok) {
      setPort(String(res.port));
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1600);
    } else {
      setError(res.error);
    }
  }

  async function regenerate() {
    setBusy(true);
    setError(null);
    const res = await desktop!.regenerateWhisperToken();
    setBusy(false);
    setStatus(res);
    if (res.ok) setCopied(false);
    else setError(res.error);
  }

  async function copyToken() {
    if (!status?.ok) return;
    try {
      await navigator.clipboard.writeText(status.token);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("Copy failed — select the token and copy it manually.");
    }
  }

  const endpoint =
    status?.ok && status.lanUrls.length > 0
      ? status.lanUrls[0]
      : `http://<this-PC>:${status?.ok ? status.port : port}/whisper`;

  return (
    <form className="connections__form" onSubmit={save}>
      <p className="connections__hint">
        Let external agents (e.g. OpenCode on Home Assistant) whisper to you.
        They POST short text to this PC; Crew speaks it locally with your
        ElevenLabs connection. Add{" "}
        <code>{'"public": true'}</code> to play it into the active voice room
        instead. Off by default; token stays on this device.
      </p>
      <label className="audio-filter">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        <span>Enable whisper intake (LAN)</span>
      </label>
      <label className="field">
        <span>Port</span>
        <input
          value={port}
          onChange={(e) => setPort(e.target.value)}
          inputMode="numeric"
          placeholder="8900"
          aria-label="Whisper intake port"
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      {status?.ok ? (
        <>
          <div className="field">
            <label htmlFor="whisper-intake-token">Device token</label>
            <div className="connections__secret">
              <input
                id="whisper-intake-token"
                type={showToken ? "text" : "password"}
                value={status.token}
                readOnly
                aria-label="Whisper intake token"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="connections__secret-toggle"
                aria-label={showToken ? "Hide token" : "Show token"}
                aria-pressed={showToken}
                onClick={() => setShowToken((v) => !v)}
              >
                {showToken ? "Hide" : "Show"}
              </button>
              <button
                type="button"
                className="btn btn--ghost connections__btn"
                onClick={() => void copyToken()}
              >
                {copied ? "Copied!" : "Copy"}
              </button>
            </div>
          </div>
          <p className="connections__meta">
            POST endpoint: <code>{endpoint}</code> ·{" "}
            {status.listening
              ? "listening on LAN"
              : status.enabled
                ? "not listening"
                : "disabled"}
          </p>
          {status.error ? (
            <p className="gate__error" role="alert">
              {status.error}
            </p>
          ) : null}
          <p className="connections__meta">
            HA agent:{" "}
            <code>{`curl -X POST ${endpoint} -H "X-Whisper-Token: $TOKEN" -H "Content-Type: application/json" -d '{"text":"Build finished."}'`}</code>
          </p>
          <div className="room-create__row">
            <button
              type="button"
              className="btn btn--ghost room-create__btn"
              onClick={() => void regenerate()}
              disabled={busy}
            >
              Regenerate token
            </button>
          </div>
        </>
      ) : null}
      {error ? (
        <p className="gate__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="room-create__row">
        <button
          type="submit"
          className="btn btn--primary room-create__btn"
          disabled={busy}
        >
          {saved ? "Saved!" : "Save whisper settings"}
        </button>
      </div>
    </form>
  );
}
