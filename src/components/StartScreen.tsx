import { useRef, useState, type FormEvent } from "react";
import { APP_NAME, APP_TAGLINE } from "../branding";
import type { Crew } from "../lib/crews";
import crowLogo from "../assets/brand/crow-logo.webp";
import heroMain from "../assets/brand/hero-main.webp";

type StartResult = { ok: true } | { ok: false; error: string };

type Props = {
  crews: Crew[];
  initialName: string;
  /** Enter an existing crew (also establishes/updates the display name). */
  onEnterCrew: (crewId: string, displayName: string) => StartResult;
  /** Create a new crew and enter it. */
  onCreateCrew: (crewName: string, displayName: string) => StartResult;
  /** Join via pasted invite code/link and enter it. */
  onJoinCrew: (code: string, displayName: string) => StartResult;
};

/**
 * First-run / crew-picker screen for generic binaries (nothing baked
 * in): pick your display name, then create your own Crew, join one
 * with an invite code, or re-enter a crew you already belong to.
 */
export function StartScreen({
  crews,
  initialName,
  onEnterCrew,
  onCreateCrew,
  onJoinCrew,
}: Props) {
  const [displayName, setDisplayName] = useState(initialName);
  const [crewName, setCrewName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  function run(action: () => StartResult) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = action();
      if (!result.ok) setError(result.error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="gate">
      <div className="gate__glow" aria-hidden />
      <div className="gate__panel start-panel">
        <div className="start-brand">
          <img
            className="start-brand__logo"
            src={crowLogo}
            alt=""
            width={56}
            height={56}
          />
          <div className="start-brand__texts">
            <h1 className="gate__brand start-brand__name">{APP_NAME}</h1>
            <p className="start-brand__tagline">{APP_TAGLINE}</p>
          </div>
        </div>
        <img
          className="start-hero"
          src={heroMain}
          alt=""
          width={1240}
          height={208}
        />
        <p className="gate__lede">
          Create your own Crew, or join one with an invite code a friend
          sends you. Your crews stay on this device — switch between
          them anytime.
        </p>

        <label className="field">
          <span>Display name</span>
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="What should people call you?"
            maxLength={32}
            autoComplete="name"
          />
        </label>

        {crews.length > 0 ? (
          <div className="start-crews">
            <h2 className="sidebar__label start-crews__label">Your crews</h2>
            <ul className="start-crew-list">
              {crews.map((crew) => (
                <li key={crew.id}>
                  <button
                    type="button"
                    className="start-crew"
                    onClick={() => run(() => onEnterCrew(crew.id, displayName))}
                    disabled={!displayName.trim()}
                    title={displayName.trim() ? `Enter ${crew.name}` : "Pick a display name first"}
                  >
                    <span className="start-crew__avatar" aria-hidden>
                      {crew.name.trim().charAt(0).toUpperCase() || "C"}
                    </span>
                    <span className="start-crew__name">{crew.name}</span>
                    <span className="start-crew__enter">Enter →</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <form
          className="gate__form start-form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            run(() => onCreateCrew(crewName, displayName));
          }}
        >
          <h2 className="sidebar__label start-crews__label">Create your own crew</h2>
          <label className="field">
            <span>Crew name</span>
            <input
              value={crewName}
              onChange={(e) => setCrewName(e.target.value)}
              placeholder="e.g. Game Night"
              maxLength={40}
            />
          </label>
          <button
            className="btn btn--primary"
            type="submit"
            disabled={busy || !displayName.trim() || !crewName.trim()}
          >
            Create crew
          </button>
          <p className="gate__hint">
            Generates a private room just for this crew. Share its invite
            code from the sidebar so friends can join.
          </p>
        </form>

        <form
          className="gate__form start-form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            run(() => onJoinCrew(joinCode, displayName));
          }}
        >
          <h2 className="sidebar__label start-crews__label">Join a crew</h2>
          <label className="field">
            <span>Invite code or link</span>
            <textarea
              className="start-join-input"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
              placeholder="Paste a crew invite code or vdo.ninja link"
              rows={3}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <button
            className="btn btn--primary"
            type="submit"
            disabled={busy || !displayName.trim() || !joinCode.trim()}
          >
            Join crew
          </button>
        </form>

        {error ? (
          <p className="gate__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
