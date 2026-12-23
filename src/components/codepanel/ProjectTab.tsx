import { useEffect, useRef, useState } from "react";
import type { CrewDesktop, ProjectBranch, ProjectStatus } from "../../lib/desktop";
import type { RoomProject } from "../../config";
import type { RoomCommandSuggestions } from "../../lib/roomCatalog";
import { encodeCrewInvite, loadCrews } from "../../lib/crews";
import { validateRoomProjectDraft } from "../../lib/roomProject";
import { externalRepoLink, repoHostInfo } from "../../lib/repoHost";
import { suggestBranchForTopic } from "../../lib/projectBind";

type Props = {
  crewId?: string;
  channelId?: string;
  topic: string;
  roomProject?: RoomProject;
  onSaveProject?: (project: RoomProject) => void;
  commandSuggestion?: RoomCommandSuggestions | null;
  onAcceptCommandSuggestion?: (
    field: "buildCommand" | "verifyCommand",
    command: string,
  ) => void;
  onDismissCommandSuggestion?: (
    field: "buildCommand" | "verifyCommand",
    command: string,
  ) => void;
  desktop?: CrewDesktop | null;
  projectStatus?: ProjectStatus | null;
  onPickRepo?: () => void;
  onRefreshRepo?: () => void;
  onUnbindRepo?: () => void;
  onSyncRepo?: () => void;
  syncingRepo?: boolean;
  projectBranches?: ProjectBranch[] | null;
  onLoadBranches?: () => void;
  onSwitchBranch?: (name: string) => void;
  switchingBranch?: string | null;
  onOpenTab: (tab: "project" | "agent" | "build" | "preview") => void;
};

function hasSavedProjectConfig(project?: RoomProject): boolean {
  return Boolean(
    project &&
      (project.repoUrl ||
        project.defaultBranch ||
        project.buildCommand ||
        project.outputDir ||
        project.verifyCommand),
  );
}

function draftFromProject(project?: RoomProject) {
  if (!project) {
    return {
      repoUrl: "",
      defaultBranch: "main",
      buildCommand: "npm run build",
      outputDir: "dist",
      verifyCommand: "npm test",
    };
  }
  return {
    repoUrl: project.repoUrl ?? "",
    defaultBranch: project.defaultBranch ?? "",
    buildCommand: project.buildCommand ?? "",
    outputDir: project.outputDir ?? "",
    verifyCommand: project.verifyCommand ?? "",
  };
}

const PROJECT_JOIN_SKIP_KEY = "crew.projectJoinSkip.v1";
const PROJECT_JOIN_SKIP_MAX_KEYS = 200;

function loadProjectJoinSkip(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(PROJECT_JOIN_SKIP_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, boolean> = {};
    let count = 0;
    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (count >= PROJECT_JOIN_SKIP_MAX_KEYS) break;
      if (
        !key ||
        key.length > 300 ||
        key === "__proto__" ||
        key === "constructor" ||
        key === "prototype"
      ) {
        continue;
      }
      if (value === true) {
        out[key] = true;
        count += 1;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveProjectJoinSkip(map: Record<string, boolean>): void {
  try {
    localStorage.setItem(PROJECT_JOIN_SKIP_KEY, JSON.stringify(map));
  } catch {
    // Persistence is best-effort.
  }
}

export function ProjectTab({
  crewId,
  channelId,
  topic,
  roomProject,
  onSaveProject,
  commandSuggestion,
  onAcceptCommandSuggestion,
  onDismissCommandSuggestion,
  desktop,
  projectStatus,
  onPickRepo,
  onRefreshRepo,
  onUnbindRepo,
  onSyncRepo,
  syncingRepo,
  projectBranches,
  onLoadBranches,
  onSwitchBranch,
  switchingBranch,
  onOpenTab,
}: Props) {
  const joinKey = crewId && channelId ? `${crewId}:${channelId}` : "";
  const hasSavedProject = hasSavedProjectConfig(roomProject);
  const [editingProject, setEditingProject] = useState(!hasSavedProject);
  const [setupDone, setSetupDone] = useState(false);
  const [projectDraft, setProjectDraft] = useState(() =>
    draftFromProject(roomProject),
  );
  const [projectError, setProjectError] = useState<string | null>(null);
  const [projectSaved, setProjectSaved] = useState(false);
  const [joinSkipState, setJoinSkipState] = useState<{
    key: string;
    skipped: boolean;
  }>(() => ({
    key: joinKey,
    skipped: joinKey ? Boolean(loadProjectJoinSkip()[joinKey]) : false,
  }));
  if (joinSkipState.key !== joinKey) {
    setJoinSkipState({
      key: joinKey,
      skipped: joinKey ? Boolean(loadProjectJoinSkip()[joinKey]) : false,
    });
  }
  const [cloningRepo, setCloningRepo] = useState(false);
  const [cloneError, setCloneError] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const inviteTimerRef = useRef<number | null>(null);
  const [confirmSync, setConfirmSync] = useState(false);
  const [showBranches, setShowBranches] = useState(false);

  useEffect(
    () => () => {
      if (inviteTimerRef.current !== null) {
        window.clearTimeout(inviteTimerRef.current);
        inviteTimerRef.current = null;
      }
    },
    [],
  );

  const projectSig = JSON.stringify([
    roomProject?.repoUrl ?? "",
    roomProject?.defaultBranch ?? "",
    roomProject?.buildCommand ?? "",
    roomProject?.outputDir ?? "",
    roomProject?.verifyCommand ?? "",
  ]);
  const [lastProjectSig, setLastProjectSig] = useState(projectSig);
  if (projectSig !== lastProjectSig) {
    setLastProjectSig(projectSig);
    setProjectDraft(draftFromProject(roomProject));
    setProjectSaved(false);
    setEditingProject(!hasSavedProject);
    setCloneError(null);
    setInviteCopied(false);
  }

  const commandSuggestionRows = [
    ...(commandSuggestion?.buildCommand
      ? [
          {
            field: "buildCommand" as const,
            label: "Build command",
            ...commandSuggestion.buildCommand,
          },
        ]
      : []),
    ...(commandSuggestion?.verifyCommand
      ? [
          {
            field: "verifyCommand" as const,
            label: "Verify command",
            ...commandSuggestion.verifyCommand,
          },
        ]
      : []),
  ];
  const projectFormOpen = editingProject || !hasSavedProject;
  const repoUrl = roomProject?.repoUrl ?? "";
  const joinSkipped = Boolean(joinKey && joinSkipState.skipped);
  const canJoinProject = Boolean(desktop && crewId && channelId && repoUrl);
  const showJoinCard = Boolean(
    canJoinProject && projectStatus == null && !joinSkipped,
  );
  const showJoinSkipNotice = Boolean(
    canJoinProject && projectStatus == null && joinSkipped,
  );
  const joinRepoInfo = showJoinCard ? repoHostInfo(repoUrl) : null;
  const draftRepoInfo = repoHostInfo(projectDraft.repoUrl);
  const joinRepoLink = showJoinCard ? externalRepoLink(repoUrl) : null;
  const joinCrew =
    showJoinCard && crewId
      ? (loadCrews().find((crew) => crew.id === crewId) ?? null)
      : null;
  const suggestedBranch =
    projectBranches && topic
      ? suggestBranchForTopic(topic, projectBranches)
      : null;
  const saveDisabled = !projectDraft.repoUrl.trim();

  const updateJoinSkip = (skipped: boolean) => {
    if (!joinKey) return;
    const map = loadProjectJoinSkip();
    if (skipped) map[joinKey] = true;
    else delete map[joinKey];
    saveProjectJoinSkip(map);
    setJoinSkipState({ key: joinKey, skipped });
  };

  const handleCloneRepo = () => {
    if (!desktop || !crewId || !channelId || !repoUrl || cloningRepo) return;
    setCloningRepo(true);
    setCloneError(null);
    void desktop
      .cloneProjectRepo(crewId, channelId, repoUrl)
      .then((result) => {
        if (!result.ok) {
          setCloneError(
            result.error ||
              "Couldn't clone the repo — check your repo access and system git/SSH credentials. Choose another folder.",
          );
          return;
        }
        if (result.cancelled || !result.status) return;
        onRefreshRepo?.();
        onLoadBranches?.();
      })
      .catch(() => {
        setCloneError(
          "Couldn't clone the repo — check your repo access and system git/SSH credentials. Choose another folder.",
        );
      })
      .finally(() => setCloningRepo(false));
  };

  const handleCopyInvite = async () => {
    if (!joinCrew) return;
    let invite = "";
    try {
      invite = encodeCrewInvite(joinCrew);
    } catch {
      return;
    }
    if (!invite) return;
    let ok = false;
    if (desktop && typeof desktop.copyText === "function") {
      try {
        ok = await desktop.copyText(invite);
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      try {
        await navigator.clipboard.writeText(invite);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok) return;
    setInviteCopied(true);
    if (inviteTimerRef.current !== null) {
      window.clearTimeout(inviteTimerRef.current);
    }
    inviteTimerRef.current = window.setTimeout(() => {
      setInviteCopied(false);
      inviteTimerRef.current = null;
    }, 2000);
  };

  const handleSaveProject = (event: React.FormEvent) => {
    event.preventDefault();
    const checked = validateRoomProjectDraft(projectDraft);
    if (!checked.ok) {
      setProjectError(checked.error);
      setProjectSaved(false);
      return;
    }
    const wasNew = !hasSavedProject;
    setProjectError(null);
    setProjectSaved(true);
    setEditingProject(false);
    if (wasNew) setSetupDone(true);
    onSaveProject?.(checked.value);
  };

  const cancelProjectEdit = () => {
    setProjectDraft(draftFromProject(roomProject));
    setProjectError(null);
    setProjectSaved(false);
    setEditingProject(false);
  };

  const projectForm = (
    <form
      className="codepanel__form codepanel__project-form"
      onSubmit={handleSaveProject}
    >
      {!hasSavedProject ? (
        <div className="codepanel__setup">
          <strong>New build room setup</strong>
          <span>Choose a repo, confirm the commands, then save.</span>
        </div>
      ) : null}
      {!hasSavedProject ? (
        <h4 className="codepanel__form-step">1 · Choose repo</h4>
      ) : null}
      <label className="field">
        <span>Repo URL (this room only — GitHub, Gitea or any Git host)</span>
        <input
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://git.example/owner/project"
          value={projectDraft.repoUrl}
          onChange={(event) =>
            setProjectDraft((d) => ({ ...d, repoUrl: event.target.value }))
          }
        />
      </label>
      <label className="field">
        <span>Default branch</span>
        <input
          type="text"
          autoComplete="off"
          spellCheck={false}
          placeholder="main"
          value={projectDraft.defaultBranch}
          onChange={(event) =>
            setProjectDraft((d) => ({
              ...d,
              defaultBranch: event.target.value,
            }))
          }
        />
      </label>
      {!hasSavedProject ? (
        <h4 className="codepanel__form-step">2 · Confirm commands</h4>
      ) : null}
      <label className="field">
        <span>Build command (no shell)</span>
        <input
          type="text"
          autoComplete="off"
          spellCheck={false}
          placeholder="npm run build"
          value={projectDraft.buildCommand}
          onChange={(event) =>
            setProjectDraft((d) => ({
              ...d,
              buildCommand: event.target.value,
            }))
          }
        />
      </label>
      <label className="field">
        <span>Static output dir (relative)</span>
        <input
          type="text"
          autoComplete="off"
          spellCheck={false}
          placeholder="dist"
          value={projectDraft.outputDir}
          onChange={(event) =>
            setProjectDraft((d) => ({
              ...d,
              outputDir: event.target.value,
            }))
          }
        />
      </label>
      <label className="field">
        <span>Verify command (optional)</span>
        <input
          type="text"
          autoComplete="off"
          spellCheck={false}
          placeholder="npm test"
          value={projectDraft.verifyCommand}
          onChange={(event) =>
            setProjectDraft((d) => ({
              ...d,
              verifyCommand: event.target.value,
            }))
          }
        />
      </label>
      <div className="codepanel__actions">
        <button
          type="submit"
          className="btn btn--primary codepanel__save"
          disabled={saveDisabled}
        >
          Save project
        </button>
        {saveDisabled ? (
          <span className="codepanel__hint codepanel__disabled-reason">
            Choose a repo first
          </span>
        ) : null}
        {hasSavedProject ? (
          <button
            type="button"
            className="btn btn--ghost codepanel__cancel"
            onClick={cancelProjectEdit}
          >
            Cancel
          </button>
        ) : null}
      </div>
      {projectError ? (
        <p className="codepanel__error" role="alert">
          {projectError}
        </p>
      ) : projectSaved ? (
        <p className="codepanel__repo-status" role="status">
          Saved for this room.
        </p>
      ) : null}
      <p className="codepanel__repo-status">
        Shared with the crew as room metadata. Commands only run on this device
        after you approve them here.{" "}
        {draftRepoInfo?.provider === "gitea" ? (
          <a
            className="codepanel__link"
            href={draftRepoInfo.newRepoUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            New on Gitea ↗
          </a>
        ) : draftRepoInfo && draftRepoInfo.provider !== "github" ? (
          draftRepoInfo.webUrl ? (
            <a
              className="codepanel__link"
              href={draftRepoInfo.webUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open repo ↗
            </a>
          ) : null
        ) : (
          <a
            className="codepanel__link"
            href="https://github.com/new"
            target="_blank"
            rel="noopener noreferrer"
          >
            New on GitHub ↗
          </a>
        )}
      </p>
    </form>
  );

  return (
    <div
      className="codepanel__panel"
      id="codepanel-panel-project"
      role="tabpanel"
      aria-labelledby="codepanel-tab-project"
    >
      {onPickRepo ? (
        <div className="codepanel__repo">
          {projectStatus ? (
            <>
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
              <button
                type="button"
                className="btn btn--ghost"
                onClick={onPickRepo}
              >
                Change…
              </button>
              {onUnbindRepo ? (
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={onUnbindRepo}
                >
                  Unbind
                </button>
              ) : null}
              {onLoadBranches ? (
                <button
                  type="button"
                  className="btn btn--ghost"
                  aria-expanded={showBranches}
                  onClick={() => {
                    const next = !showBranches;
                    setShowBranches(next);
                    if (next && projectBranches === null) onLoadBranches();
                  }}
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
            </>
          ) : (
            <>
              <span className="codepanel__repo-status">
                No local repo bound on this device.
              </span>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={onPickRepo}
              >
                Choose repo…
              </button>
            </>
          )}
        </div>
      ) : null}
      {setupDone && hasSavedProject ? (
        <div className="codepanel__setup-done" role="status">
          <div>
            <strong>Setup complete</strong>
            <span>Project saved — open Preview to see live or hotloaded builds.</span>
          </div>
          <div className="codepanel__setup-actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => onOpenTab("preview")}
            >
              Open Preview
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => onOpenTab("agent")}
            >
              Configure agents
            </button>
          </div>
        </div>
      ) : null}
      {showJoinCard ? (
        <section className="codepanel__join" aria-label="Join this project">
          <div className="codepanel__join-head">
            <strong>Join this project</strong>
            <span className="codepanel__join-note">
              Chat and audio work without a clone — clone or use an existing
              folder to preview and build code on this device.
            </span>
          </div>
          <div className="codepanel__join-repo">
            <code className="codepanel__join-url">{repoUrl}</code>
            {joinRepoLink ? (
              <a
                className="codepanel__link"
                href={joinRepoLink.href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {joinRepoLink.label}
              </a>
            ) : null}
          </div>
          <div className="codepanel__join-actions">
            <button
              type="button"
              className="btn btn--primary codepanel__join-btn"
              disabled={cloningRepo}
              onClick={handleCloneRepo}
            >
              {cloningRepo ? "Cloning…" : "Clone repo…"}
            </button>
            {onPickRepo ? (
              <button
                type="button"
                className="btn btn--ghost codepanel__join-btn"
                disabled={cloningRepo}
                onClick={() => {
                  setCloneError(null);
                  onPickRepo();
                }}
              >
                Use existing folder…
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn--ghost codepanel__join-btn"
              disabled={cloningRepo}
              onClick={() => updateJoinSkip(true)}
            >
              Skip — just here for chat &amp; audio
            </button>
          </div>
          {cloningRepo ? (
            <p className="codepanel__join-note" role="status">
              Cloning into a new folder — this can take a minute.
            </p>
          ) : null}
          {cloneError ? (
            <p className="codepanel__error" role="alert">
              {cloneError}
            </p>
          ) : null}
          {joinRepoInfo?.provider === "github" ? (
            <p className="codepanel__join-note">
              Private repo? Each crewmate needs GitHub access to it —{" "}
              <a
                className="codepanel__link"
                href={joinRepoInfo.collaboratorUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Manage collaborators on GitHub ↗
              </a>
              . CrewCrows never stores git credentials.
            </p>
          ) : joinRepoInfo?.provider === "gitea" ? (
            <p className="codepanel__join-note">
              Private repo? Each crewmate needs Gitea access to it —{" "}
              <a
                className="codepanel__link"
                href={joinRepoInfo.collaboratorUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Manage collaborators on Gitea ↗
              </a>
              . CrewCrows never stores git credentials.
            </p>
          ) : joinRepoInfo ? (
            <p className="codepanel__join-note">
              Private repo? Each crewmate needs repo access on this Git host.
              CrewCrows never stores git credentials.
            </p>
          ) : null}
          {joinCrew ? (
            <div className="codepanel__join-invite">
              <button
                type="button"
                className="btn btn--ghost codepanel__join-btn codepanel__join-copy"
                onClick={() => void handleCopyInvite()}
              >
                {inviteCopied ? "Copied!" : "Copy crew invite"}
              </button>
              <p className="codepanel__join-note">
                They join the crew, open this room, clone/bind the repo (or skip
                for chat/audio), and need{" "}
                {joinRepoInfo?.provider === "github"
                  ? "GitHub collaborator access"
                  : joinRepoInfo?.provider === "gitea"
                    ? "Gitea collaborator access"
                    : "repo access"}{" "}
                if private.
              </p>
            </div>
          ) : null}
        </section>
      ) : showJoinSkipNotice ? (
        <div className="codepanel__join-skip">
          <span className="codepanel__join-note">
            No local repo bound — chat and audio still work.
          </span>
          <button
            type="button"
            className="btn btn--ghost codepanel__join-btn codepanel__connect-repo"
            onClick={() => updateJoinSkip(false)}
          >
            Connect repo
          </button>
        </div>
      ) : null}
      {onSaveProject ? (
        <div className="codepanel__project">
          {projectFormOpen ? (
            projectForm
          ) : (
            <div className="codepanel__project-summary">
              <div className="codepanel__panel-head">
                <strong>Project config</strong>
                <button
                  type="button"
                  className="btn btn--ghost codepanel__project-edit"
                  onClick={() => {
                    setEditingProject(true);
                    setProjectSaved(false);
                    setProjectError(null);
                  }}
                >
                  Edit project
                </button>
              </div>
              <dl className="codepanel__summary-grid">
                <div className="codepanel__summary-row">
                  <dt>Repo URL</dt>
                  <dd>{roomProject?.repoUrl || "—"}</dd>
                </div>
                <div className="codepanel__summary-row">
                  <dt>Branch</dt>
                  <dd>{roomProject?.defaultBranch || "—"}</dd>
                </div>
                <div className="codepanel__summary-row">
                  <dt>Build command</dt>
                  <dd>{roomProject?.buildCommand || "—"}</dd>
                </div>
                <div className="codepanel__summary-row">
                  <dt>Output dir</dt>
                  <dd>{roomProject?.outputDir || "—"}</dd>
                </div>
                <div className="codepanel__summary-row">
                  <dt>Verify command</dt>
                  <dd>{roomProject?.verifyCommand || "—"}</dd>
                </div>
              </dl>
              {projectSaved ? (
                <p className="codepanel__repo-status" role="status">
                  Saved for this room.
                </p>
              ) : null}
            </div>
          )}
          {commandSuggestionRows.length > 0 && onAcceptCommandSuggestion ? (
            <div className="codepanel__suggestion" role="status">
              {commandSuggestionRows.map((row) => (
                <div key={row.field} className="codepanel__suggestion-row">
                  <span className="codepanel__suggestion-text">
                    <strong>{row.from}</strong> suggested a{" "}
                    {row.label.toLowerCase()} (not applied):{" "}
                    <code>{row.command}</code>
                  </span>
                  <span className="codepanel__suggestion-actions">
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={() =>
                        onAcceptCommandSuggestion(row.field, row.command)
                      }
                    >
                      Accept
                    </button>
                    {onDismissCommandSuggestion ? (
                      <button
                        type="button"
                        className="btn btn--ghost"
                        onClick={() =>
                          onDismissCommandSuggestion(row.field, row.command)
                        }
                      >
                        Dismiss
                      </button>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <p className="codepanel__hint">
          Project configuration is available in the desktop app.
        </p>
      )}
      {showBranches && onLoadBranches ? (
        <div className="codepanel__branches">
          {!projectBranches ? (
            <span className="codepanel__repo-status">Loading branches…</span>
          ) : projectBranches.length === 0 ? (
            <span className="codepanel__repo-status">No local branches.</span>
          ) : (
            projectBranches.map((branch) => (
              <div key={branch.name} className="codepanel__branch-row">
                <span className="codepanel__branch-name">
                  {branch.name}
                  {branch.current ? " · current" : ""}
                  {branch.name === suggestedBranch ? " · topic match" : ""}
                </span>
                <span className="codepanel__repo-status">{branch.head}</span>
                {!branch.current && onSwitchBranch ? (
                  <button
                    type="button"
                    className="btn btn--ghost"
                    disabled={switchingBranch !== null}
                    onClick={() => onSwitchBranch(branch.name)}
                  >
                    {switchingBranch === branch.name ? "Switching…" : "Switch"}
                  </button>
                ) : null}
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
