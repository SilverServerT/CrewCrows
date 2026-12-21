import { useMemo, useState, type FormEvent } from "react";
import { config, configReady } from "../config";
import { createSession, type Session } from "../lib/invite";

type Props = {
  initialToken?: string | null;
  onAuthenticated: (session: Session) => void;
};

export function InviteGate({ initialToken, onAuthenticated }: Props) {
  const readiness = useMemo(() => configReady(), []);
  const [token, setToken] = useState(initialToken ?? "");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const result = await createSession(token, displayName);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onAuthenticated(result.session);
  }

  return (
    <div className="gate">
      <div className="gate__glow" aria-hidden />
      <div className="gate__panel">
        <p className="gate__eyebrow">Private rooms</p>
        <h1 className="gate__brand">{config.serverName}</h1>
        <p className="gate__lede">
          Voice and camera channels for a small crew. Enter with your invite —
          no account needed.
        </p>

        {!readiness.ok ? (
          <p className="gate__error" role="alert">
            {readiness.reason}
          </p>
        ) : (
          <form className="gate__form" onSubmit={onSubmit}>
            <label className="field">
              <span>Invite token</span>
              <input
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste invite or open an invite link"
                autoComplete="off"
                spellCheck={false}
                required
              />
            </label>
            <label className="field">
              <span>Display name</span>
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="What should people call you?"
                maxLength={32}
                required
              />
            </label>
            {error ? (
              <p className="gate__error" role="alert">
                {error}
              </p>
            ) : null}
            <button className="btn btn--primary" type="submit" disabled={busy}>
              {busy ? "Checking…" : "Enter"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
