import type { FormEvent } from "react";
import type { Crew } from "../lib/crews";

export type SidebarCrewsState = {
  creatingCrew: boolean;
  newCrewName: string;
  joiningCrew: boolean;
  joinCodeText: string;
  crewFormError: string | null;
  setCreatingCrew: (creating: boolean) => void;
  setNewCrewName: (name: string) => void;
  setJoiningCrew: (joining: boolean) => void;
  setJoinCodeText: (code: string) => void;
  setCrewFormError: (error: string | null) => void;
  submitCrew: (e: FormEvent) => void;
  submitJoinCrew: (e: FormEvent) => void;
  leaveCrew: (crew: Crew) => void;
};

type Props = {
  crews: Crew[];
  activeCrewId: string;
  activeCrew: Crew | null;
  onSwitchCrew: (crewId: string) => void;
  state: SidebarCrewsState;
};

export function SidebarCrews({
  crews,
  activeCrewId,
  activeCrew,
  onSwitchCrew,
  state,
}: Props) {
  const {
    creatingCrew,
    newCrewName,
    joiningCrew,
    joinCodeText,
    crewFormError,
    setCreatingCrew,
    setNewCrewName,
    setJoiningCrew,
    setJoinCodeText,
    setCrewFormError,
    submitCrew,
    submitJoinCrew,
    leaveCrew,
  } = state;

  return (
    <div className="sidebar__section">
      <div className="sidebar__section-head">
        <h2 className="sidebar__label">Crews</h2>
        {!creatingCrew && !joiningCrew ? (
          <button
            type="button"
            className="section-add-btn"
            onClick={() => {
              setJoiningCrew(true);
              setCreatingCrew(false);
              setCrewFormError(null);
            }}
          >
            Join crew
          </button>
        ) : null}
      </div>
      <div className="crew-tiles">
        <button
          type="button"
          className="crew-tile crew-tile--create"
          onClick={() => {
            setCreatingCrew(true);
            setJoiningCrew(false);
            setCrewFormError(null);
          }}
          title="New crew"
          aria-label="New crew"
        >
          <span aria-hidden>+</span>
        </button>
        {crews.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`crew-tile${c.id === activeCrewId ? " crew-tile--active" : ""}`}
            onClick={() => onSwitchCrew(c.id)}
            aria-current={c.id === activeCrewId ? "true" : undefined}
            aria-label={c.name}
            title={c.id === activeCrewId ? `${c.name} (current)` : `Switch to ${c.name}`}
          >
            <span aria-hidden>
              {c.name.trim().charAt(0).toUpperCase() || "C"}
            </span>
          </button>
        ))}
        {activeCrew ? (
          <button
            type="button"
            className="crew-tile crew-tile--leave"
            title={`Leave ${activeCrew.name}`}
            aria-label={`Leave ${activeCrew.name}`}
            onClick={() => leaveCrew(activeCrew)}
          >
            <span aria-hidden>×</span>
          </button>
        ) : null}
      </div>
      {creatingCrew ? (
        <form className="room-create" onSubmit={submitCrew}>
          <input
            className="mic-select"
            value={newCrewName}
            onChange={(e) => setNewCrewName(e.target.value)}
            placeholder="New crew name"
            maxLength={40}
            autoFocus
            aria-label="New crew name"
            aria-invalid={crewFormError ? true : undefined}
            aria-describedby={crewFormError ? "crew-form-error" : undefined}
          />
          <div className="room-create__row">
            <button
              type="submit"
              className="btn btn--primary room-create__btn"
              disabled={!newCrewName.trim()}
            >
              Create
            </button>
            <button
              type="button"
              className="btn btn--ghost room-create__btn"
              onClick={() => {
                setCreatingCrew(false);
                setCrewFormError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : joiningCrew ? (
        <form className="room-create" onSubmit={submitJoinCrew}>
          <textarea
            className="mic-select crew-join-input"
            value={joinCodeText}
            onChange={(e) => setJoinCodeText(e.target.value)}
            placeholder="Paste crew invite code or link"
            rows={3}
            autoFocus
            aria-label="Crew invite code or link"
            aria-invalid={crewFormError ? true : undefined}
            aria-describedby={crewFormError ? "crew-form-error" : undefined}
          />
          <div className="room-create__row">
            <button
              type="submit"
              className="btn btn--primary room-create__btn"
              disabled={!joinCodeText.trim()}
            >
              Join
            </button>
            <button
              type="button"
              className="btn btn--ghost room-create__btn"
              onClick={() => {
                setJoiningCrew(false);
                setCrewFormError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}
      {crewFormError ? (
        <p className="gate__hint" role="alert" id="crew-form-error">
          {crewFormError}
        </p>
      ) : null}
    </div>
  );
}
