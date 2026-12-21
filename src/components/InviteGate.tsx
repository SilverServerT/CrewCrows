import { useMemo, useState, type FormEvent } from "react";
import { APP_NAME, APP_TAGLINE } from "../branding";
import { config, configReady } from "../config";
import crowLogo from "../assets/brand/crow-logo.webp";
import {
  createPasswordSession,
  createSession,
  type Session,
} from "../lib/invite";

type Props = {
  initialToken?: string | null;
  onAuthenticated: (session: Session) => void;
};

type Mode = "invite" | "password";

export function InviteGate({ initialToken, onAuthenticated }: Props) {
  const readiness = useMemo(() => configReady(), []);
  const [mode, setMode] = useState<Mode>("invite");
  const [token, setToken] = useState(initialToken ?? "");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const result =
      mode === "password"
        ? await createPasswordSession(password, displayName)
        : await createSession(token, displayName);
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
        <div className="start-brand start-brand--small">
          <img
            className="start-brand__logo start-brand__logo--small"
            src={crowLogo}
            alt=""
            width={44}
            height={44}
          />
          <div className="start-brand__texts">
            <h1 className="gate__brand start-brand__name">{APP_NAME}</h1>
            <p className="start-brand__tagline">{APP_TAGLINE}</p>
          </div>
        </div>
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
            {config.guestPasswordHash ? (
            <div className="gate-mode" role="tablist" aria-label="Join method">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "invite"}
                className={`gate-mode__btn${mode === "invite" ? " gate-mode__btn--active" : ""}`}
                onClick={() => {
                  setMode("invite");
                  setError(null);
                }}
              >
                Invite link
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "password"}
                className={`gate-mode__btn${mode === "password" ? " gate-mode__btn--active" : ""}`}
                onClick={() => {
                  setMode("password");
                  setError(null);
                }}
              >
                Password
              </button>
            </div>
            ) : null}
            {mode === "invite" ? (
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
            ) : (
              <>
                <label className="field">
                  <span>Guest password</span>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter the server password"
                    autoComplete="current-password"
                    required
                  />
                </label>
                {!config.guestPasswordHash ? (
                  <p className="gate__hint">
                    Password joining isn't configured on this server yet (set
                    VITE_GUEST_PASSWORD_HASH at build time).
                  </p>
                ) : null}
              </>
            )}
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
