import type { FormEvent } from "react";
import type { Crew } from "../lib/crews";
import { APP_NAME, APP_VERSION } from "../branding";
import crowMark from "../assets/brand/crow-mark.webp";
import { useHeaderScene } from "../hooks/useHeaderScene";
import { crewNameLines, FIRST_LINE_CHARS } from "../lib/crewNameLines";
import { CrowAvatar } from "./CrowAvatar";

export type SidebarHeaderState = {
  editingName: boolean;
  nameDraft: string;
  onNameDraftChange: (value: string) => void;
  onStartEditName: () => void;
  onSaveName: (e: FormEvent) => void;
  onCancelEditName: () => void;
};

type Props = {
  activeChannelId: string | null;
  crewName: string;
  activeCrew: Crew | null;
  selfName: string;
  onSignOut: () => void;
  onToggleSidebar: () => void;
  state: SidebarHeaderState;
};

export function SidebarHeader({
  activeChannelId,
  crewName,
  activeCrew,
  selfName,
  onSignOut,
  onToggleSidebar,
  state,
}: Props) {
  const { scene, picture } = useHeaderScene();
  const nameLines = crewNameLines(crewName);
  return (
    <header className="sidebar__header" data-scene={scene}>
      <img className="sidebar__scene" src={picture} alt="" draggable={false} />
      <div className="sidebar__header-row">
        {activeChannelId ? (
          <h1
            className={`sidebar__brand${nameLines.first.length > FIRST_LINE_CHARS ? " sidebar__brand--long" : ""}`}
          >
            {/* The version number is placed behind this part, in sidebar.css. */}
            <span className="sidebar__brand-first">{nameLines.first}</span>
            {nameLines.rest ? <> <span className="sidebar__brand-rest">{nameLines.rest}</span></> : null}
          </h1>
        ) : (
          <div className="brand-lockup">
            <img
              className="brand-lockup__logo"
              src={crowMark}
              alt=""
              width={34}
              height={34}
            />
            <div className="brand-lockup__texts">
              <span className="brand-lockup__name">{APP_NAME}</span>
              <h1 className="sidebar__brand">{crewName}</h1>
            </div>
          </div>
        )}
        <span className="sidebar__version">v{APP_VERSION}</span>
        <button
          type="button"
          className="rail-btn rail-btn--small"
          onClick={onToggleSidebar}
          title="Collapse sidebar"
          aria-label="Collapse sidebar"
        >
          «
        </button>
      </div>
      {activeCrew?.project?.repoUrl ? (
        <div className="sidebar__project">
          <span>Project:</span>{" "}
          {activeCrew.project.repoUrl.startsWith("http") ? (
            <a
              href={activeCrew.project.repoUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={activeCrew.project.repoUrl}
            >
              {activeCrew.project.repoUrl.replace(/^https?:\/\//, "")}
            </a>
          ) : (
            <span title={activeCrew.project.repoUrl}>
              {activeCrew.project.repoUrl}
            </span>
          )}
          {activeCrew.project.defaultBranch ? (
            <span> · {activeCrew.project.defaultBranch}</span>
          ) : null}
        </div>
      ) : null}
      {state.editingName ? (
        <form className="name-edit" onSubmit={state.onSaveName}>
          <input
            value={state.nameDraft}
            onChange={(e) => state.onNameDraftChange(e.target.value)}
            maxLength={32}
            autoFocus
            onFocus={(e) => e.target.select()}
            aria-label="Display name"
          />
          <button type="submit" className="btn btn--primary name-edit__btn">
            Save
          </button>
          <button
            type="button"
            className="btn btn--ghost name-edit__btn"
            onClick={state.onCancelEditName}
          >
            Cancel
          </button>
        </form>
      ) : (
        <div className="sidebar__you">
          <CrowAvatar name={selfName} size={26} />
          <span className="sidebar__you-name">{selfName}</span>
          <button
            type="button"
            className="sidebar__you-btn"
            onClick={state.onStartEditName}
            title="Change display name"
            aria-label="Change display name"
          >
            <span aria-hidden>✎</span>
          </button>
          <button
            type="button"
            className="sidebar__you-btn"
            onClick={onSignOut}
            title="Sign out"
            aria-label="Sign out"
          >
            <span aria-hidden>⎋</span>
          </button>
        </div>
      )}
    </header>
  );
}
