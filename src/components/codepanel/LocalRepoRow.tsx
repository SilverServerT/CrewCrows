import { useState } from "react";
import type { ProjectStatus } from "../../lib/desktop";

type Props = {
  projectStatus?: ProjectStatus | null;
  onPickRepo: () => void;
  onNewProject?: () => void;
  onRefreshRepo?: () => void;
  onUnbindRepo?: () => void;
  onSyncRepo?: () => void;
  syncingRepo?: boolean;
  showBranches: boolean;
  onToggleBranches?: () => void;
};

/** This device's repo for the room, or the ways to give it one. */
export function LocalRepoRow({
  projectStatus,
  onPickRepo,
  onNewProject,
  onRefreshRepo,
  onUnbindRepo,
  onSyncRepo,
  syncingRepo,
  showBranches,
  onToggleBranches,
}: Props) {
  const [confirmSync, setConfirmSync] = useState(false);

  if (!projectStatus) {
    return (
      <div className="codepanel__repo">
        <span className="codepanel__repo-status">
          No local repo bound on this device.
        </span>
        <button type="button" className="btn btn--ghost" onClick={onPickRepo}>
          Choose repo…
        </button>
        {onNewProject ? (
          <button
            type="button"
            className="btn btn--ghost codepanel__new-project"
            onClick={onNewProject}
          >
            New project…
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="codepanel__repo">
      <span className="codepanel__repo-status">
        Local repo: {projectStatus.name} · {projectStatus.branch}
        {projectStatus.head ? ` · ${projectStatus.head}` : ""}
      </span>
      {onRefreshRepo ? (
        <button
          type="button"
          className="btn btn--ghost"
          onClick={onRefreshRepo}
        >
          Refresh
        </button>
      ) : null}
      <button type="button" className="btn btn--ghost" onClick={onPickRepo}>
        Change…
      </button>
      {onUnbindRepo ? (
        <button type="button" className="btn btn--ghost" onClick={onUnbindRepo}>
          Unbind
        </button>
      ) : null}
      {onToggleBranches ? (
        <button
          type="button"
          className="btn btn--ghost"
          aria-expanded={showBranches}
          onClick={onToggleBranches}
        >
          Branches…
        </button>
      ) : null}
      {onSyncRepo &&
      projectStatus.behind !== null &&
      projectStatus.behind > 0 ? (
        confirmSync ? (
          <>
            <span className="codepanel__repo-status">
              Fetch + replay your stack onto the latest?
            </span>
            <button
              type="button"
              className="btn btn--primary"
              disabled={syncingRepo}
              onClick={() => {
                setConfirmSync(false);
                onSyncRepo();
              }}
            >
              {syncingRepo ? "Syncing…" : "Sync now"}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              disabled={syncingRepo}
              onClick={() => setConfirmSync(false)}
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn--primary"
            disabled={syncingRepo}
            onClick={() => setConfirmSync(true)}
          >
            Sync ↓{projectStatus.behind}
          </button>
        )
      ) : null}
    </div>
  );
}
