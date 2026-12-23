import type { CrewDesktop, ProjectStatus } from "../../lib/desktop";
import type { RoomProject } from "../../config";
import type { RoomCommandSuggestion } from "../../lib/roomCatalog";
import { LandingPanel } from "../LandingPanel";

type Props = {
  crewId?: string;
  channelId?: string;
  roomProject?: RoomProject;
  hasSavedProject: boolean;
  projectStatus?: ProjectStatus | null;
  onBuildPublish?: () => void;
  buildingPublish?: boolean;
  buildPublishError?: string | null;
  buildLog?: string | null;
  commandSuggestions: RoomCommandSuggestion[];
  desktop?: CrewDesktop | null;
  onRefreshRepo?: () => void;
};

export function BuildTab({
  crewId,
  channelId,
  roomProject,
  hasSavedProject,
  projectStatus,
  onBuildPublish,
  buildingPublish,
  buildPublishError,
  buildLog,
  commandSuggestions,
  desktop,
  onRefreshRepo,
}: Props) {
  const disabledReason = buildingPublish
    ? "Build already running…"
    : !hasSavedProject
      ? "Save a project first"
      : !roomProject?.outputDir
        ? "Set an output folder in Project first"
        : !projectStatus
          ? "Bind a local repo first"
          : null;
  return (
    <div
      className="codepanel__panel"
      id="codepanel-panel-build"
      role="tabpanel"
      aria-labelledby="codepanel-tab-build"
    >
      {onBuildPublish ? (
        <div className="codepanel__build">
          <div className="codepanel__panel-head">
            <strong>Build &amp; publish</strong>
          </div>
          <div className="codepanel__hotrow codepanel__buildrow">
            <span className="codepanel__hot-label">Build:</span>
            <span className="codepanel__repo-status">
              {roomProject?.buildCommand
                ? `Command: ${roomProject.buildCommand}`
                : "No build command (serve output dir as-is)"}
              {roomProject?.outputDir
                ? ` · output: ${roomProject.outputDir}`
                : " · set an output dir to publish"}
            </span>
            <button
              type="button"
              className="btn btn--primary"
              disabled={Boolean(disabledReason)}
              onClick={onBuildPublish}
            >
              {buildingPublish ? "Building…" : "Build & publish"}
            </button>
            {disabledReason ? (
              <span className="codepanel__hint codepanel__disabled-reason">
                {disabledReason}
              </span>
            ) : null}
            {buildPublishError ? (
              <span className="codepanel__error" role="alert">
                {buildPublishError}
              </span>
            ) : null}
          </div>
          {commandSuggestions.length > 0 ? (
            <p className="codepanel__suggestion-note" role="status">
              A peer suggested a different command. It is not applied — review
              and accept it in the Project tab first.
            </p>
          ) : null}
          <div className="codepanel__logblock">
            <div className="codepanel__panel-head">
              <strong>Output log</strong>
            </div>
            <pre className="codepanel__build-log" aria-label="Build output log">
              {buildLog?.trim() ? buildLog : "No build output yet."}
            </pre>
          </div>
        </div>
      ) : (
        <div className="codepanel__build">
          <div className="codepanel__panel-head">
            <strong>Build &amp; publish</strong>
          </div>
          <p className="codepanel__hint">
            Build &amp; publish needs the desktop app.
          </p>
        </div>
      )}
      {crewId && channelId && desktop ? (
        <LandingPanel
          key={`${crewId}:${channelId}:${projectStatus?.name ?? "unbound"}:${roomProject?.updatedAt ?? 0}`}
          crewId={crewId}
          channelId={channelId}
          defaultVerifyCommand={roomProject?.verifyCommand}
          desktop={desktop}
          projectStatus={projectStatus ?? null}
          onRefreshStatus={onRefreshRepo}
        />
      ) : null}
    </div>
  );
}
