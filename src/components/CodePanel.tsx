import { useState } from "react";
import type { CrewLivePresence } from "../lib/livePreview";
import type {
  CrewDesktop,
  ProjectBranch,
  ProjectStatus,
} from "../lib/desktop";
import type { RoomProject } from "../config";
import type { RoomCommandSuggestions } from "../lib/roomCatalog";
import { shortBuildId } from "../lib/hotload";
import { projectStatusSummary } from "../lib/projectBind";
import { CodePanelStatus } from "./codepanel/CodePanelStatus";
import { ProjectTab } from "./codepanel/ProjectTab";
import { AgentsTab } from "./codepanel/AgentsTab";
import { BuildTab } from "./codepanel/BuildTab";
import { PreviewTab } from "./codepanel/PreviewTab";
import { ProjectChangeNotice } from "./codepanel/ProjectChangeNotice";
import type { ProjectChange } from "../lib/projectChange";

/** One preview tab: the dev-server tab, our published build, or a peer's. */
export type HotTabView = {
  id: string;
  label: string;
  kind: "dev" | "own" | "foreign";
  /** Local loopback session URL (dev tab: the user's dev-server URL). */
  url: string | null;
  /** Snapshot currently displayed; changes reload the sandboxed frame. */
  displayBuildId?: string | null;
  announcedBuildId?: string | null;
  localBuildId?: string | null;
  stateLabel?: string | null;
  pill?: string | null;
  following?: boolean;
  viewingNames?: string[];
  gone?: boolean;
  reloadNonce?: number;
};
import type { NewProjectState } from "../hooks/useNewProject";

type Props = {
  previewUrl: string;
  topic: string;
  head: string;
  presence: CrewLivePresence[];
  selfName: string;
  crewId?: string;
  channelId?: string;
  roomProject?: RoomProject;
  onSaveProject?: (project: RoomProject) => void;
  /** A teammate's change to this room's project, waiting for the owner. */
  projectChange?: ProjectChange;
  onAcceptProjectChange?: (change: ProjectChange) => void;
  onKeepProject?: (change: ProjectChange) => void;
  commandSuggestion?: RoomCommandSuggestions | null;
  onAcceptCommandSuggestion?: (
    field: "buildCommand" | "verifyCommand",
    command: string,
  ) => void;
  onDismissCommandSuggestion?: (
    field: "buildCommand" | "verifyCommand",
    command: string,
  ) => void;
  agentRepoAccess?: {
    read: boolean;
    write: boolean;
    allowRemoteWrite: boolean;
  };
  onSetAgentRepoAccess?: (next: {
    read: boolean;
    write: boolean;
    allowRemoteWrite: boolean;
  }) => void;
  onBuildPublish?: () => void;
  buildingPublish?: boolean;
  buildPublishError?: string | null;
  buildLog?: string | null;
  desktop?: CrewDesktop | null;
  projectStatus?: ProjectStatus | null;
  onPickRepo?: () => void;
  newProject?: NewProjectState;
  onRefreshRepo?: () => void;
  onUnbindRepo?: () => void;
  onSyncRepo?: () => void;
  syncingRepo?: boolean;
  projectBranches?: ProjectBranch[] | null;
  onLoadBranches?: () => void;
  onSwitchBranch?: (name: string) => void;
  switchingBranch?: string | null;
  sharedAgents?: Array<{ agent: string; owner: string }>;
  ownSharedLabel?: string | null;
  onAskAgent?: (
    agent: string,
    prompt: string,
    chainStep?: { agent: string; prompt: string; targetOwner?: string },
    targetOwner?: string,
  ) => void;
  onSavePreview: (url: string, topic: string, head: string) => string | null | void;
  watchShared?: boolean;
  onToggleWatchShared?: () => void;
  hotTabs?: HotTabView[];
  activeHotTab?: string;
  onSelectHotTab?: (id: string) => void;
  onToggleFollowHot?: (tabId: string) => void;
  onHotPillClick?: (tabId: string) => void;
  onReloadHotTab?: (tabId: string) => void;
  hotloadStatus?: {
    name: string;
    buildId: string;
    fileCount: number;
    publishing: boolean;
  } | null;
  hotloadBusy?: boolean;
  hotloadError?: string | null;
  hotDetectedBuildId?: string | null;
  onHotloadPublish?: () => void;
  onHotloadStop?: () => void;
  hotloadUnavailable?: boolean;
};

function formatHead(head: string): string {
  if (!head) return "no head";
  return head.length > 12 ? `${head.slice(0, 12)}…` : head;
}

const MAIN_TABS = [
  { id: "project", label: "Project" },
  { id: "agent", label: "Agents" },
  { id: "build", label: "Build" },
  { id: "preview", label: "Preview" },
] as const;

type MainTab = (typeof MAIN_TABS)[number]["id"];

function hasRoomProjectConfig(project?: RoomProject): boolean {
  return Boolean(
    project &&
      (project.repoUrl ||
        project.defaultBranch ||
        project.buildCommand ||
        project.outputDir ||
        project.verifyCommand),
  );
}

/**
 * Build Room panel: status line, four tabs (Project, Agents, Build,
 * Preview), live presence. Each tab lives in its own component under
 * `codepanel/`.
 */
export function CodePanel({
  previewUrl,
  topic,
  head,
  presence,
  selfName,
  onSavePreview,
  watchShared,
  onToggleWatchShared,
  crewId,
  channelId,
  roomProject,
  onSaveProject,
  projectChange,
  onAcceptProjectChange,
  onKeepProject,
  commandSuggestion,
  onAcceptCommandSuggestion,
  onDismissCommandSuggestion,
  agentRepoAccess,
  onSetAgentRepoAccess,
  onBuildPublish,
  buildingPublish,
  buildPublishError,
  buildLog,
  desktop,
  projectStatus,
  onPickRepo,
  newProject,
  onRefreshRepo,
  onUnbindRepo,
  onSyncRepo,
  syncingRepo,
  projectBranches,
  onLoadBranches,
  onSwitchBranch,
  switchingBranch,
  sharedAgents,
  ownSharedLabel,
  onAskAgent,
  hotTabs,
  activeHotTab,
  onSelectHotTab,
  onToggleFollowHot,
  onHotPillClick,
  onReloadHotTab,
  hotloadStatus,
  hotloadBusy,
  hotloadError,
  hotDetectedBuildId,
  onHotloadPublish,
  onHotloadStop,
  hotloadUnavailable,
}: Props) {
  const hasSavedProject = hasRoomProjectConfig(roomProject);
  const [activeTab, setActiveTab] = useState<MainTab>(() =>
    hasSavedProject ? "preview" : "project",
  );
  const someoneSharing = presence.some(
    (entry) => entry.sharing === true && entry.from !== selfName,
  );

  const lastBuild = buildingPublish
    ? "Building…"
    : hotloadStatus?.publishing
      ? `${hotloadStatus.name} · ${shortBuildId(hotloadStatus.buildId)}`
      : hotDetectedBuildId
        ? `New build ${shortBuildId(hotDetectedBuildId)}`
        : buildPublishError
          ? "Failed — see Build tab"
          : buildLog
            ? "Built"
            : "No build yet";

  const commandSuggestions =
    commandSuggestion &&
    (commandSuggestion.buildCommand || commandSuggestion.verifyCommand)
      ? [
          {
            roomId: "",
            from:
              commandSuggestion.buildCommand?.from ??
              commandSuggestion.verifyCommand?.from ??
              "Peer",
            ts:
              commandSuggestion.buildCommand?.ts ??
              commandSuggestion.verifyCommand?.ts ??
              0,
            ...(commandSuggestion.buildCommand
              ? { buildCommand: commandSuggestion.buildCommand.command }
              : {}),
            ...(commandSuggestion.verifyCommand
              ? { verifyCommand: commandSuggestion.verifyCommand.command }
              : {}),
          },
        ]
      : [];

  const handleMainTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (
      event.key !== "ArrowRight" &&
      event.key !== "ArrowLeft" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }
    event.preventDefault();
    let nextIndex = index;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % MAIN_TABS.length;
    else if (event.key === "ArrowLeft")
      nextIndex = (index - 1 + MAIN_TABS.length) % MAIN_TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else nextIndex = MAIN_TABS.length - 1;
    const next = MAIN_TABS[nextIndex];
    setActiveTab(next.id);
    requestAnimationFrame(() => {
      document.getElementById(`codepanel-tab-${next.id}`)?.focus();
    });
  };

  return (
    <section className="codepanel">
      <CodePanelStatus
        projectStatus={projectStatus}
        roomProject={roomProject}
        lastBuild={lastBuild}
      />
      <div
        className="codepanel__main-tabs"
        role="tablist"
        aria-label="Build room sections"
      >
        {MAIN_TABS.map((tab, index) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`codepanel-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`codepanel-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              data-tab={tab.id}
              className={`btn btn--ghost codepanel__main-tab${
                selected ? " codepanel__main-tab--active" : ""
              }`}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => handleMainTabKeyDown(event, index)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div className="codepanel__presence" aria-label="Live presence">
        {presence.length === 0 ? (
          <span className="codepanel__presence-empty">
            No live presence yet
          </span>
        ) : (
          presence.map((entry) => (
            <span
              key={`${entry.from}:${entry.topic}`}
              className="codepanel__chip"
            >
              {entry.from}
              {entry.from === selfName ? " (you)" : ""} · @{entry.topic} ·{" "}
              {formatHead(entry.head)} · {entry.state}
              {entry.sharing ? " · sharing screen" : ""}
              {entry.from !== selfName &&
              head &&
              entry.head &&
              entry.head !== head
                ? " · different head"
                : ""}
            </span>
          ))
        )}
        {someoneSharing && onToggleWatchShared ? (
          <button
            type="button"
            className="btn btn--ghost codepanel__watch"
            onClick={onToggleWatchShared}
            aria-pressed={watchShared ?? false}
          >
            {watchShared ? "Hide shared screen" : "Watch shared screen"}
          </button>
        ) : null}
      </div>

      {projectChange && onAcceptProjectChange && onKeepProject ? (
        <ProjectChangeNotice
          change={projectChange}
          current={roomProject}
          onAccept={() => onAcceptProjectChange(projectChange)}
          onKeep={() => onKeepProject(projectChange)}
        />
      ) : null}

      {activeTab === "project" ? (
        <ProjectTab
          crewId={crewId}
          channelId={channelId}
          topic={topic}
          roomProject={roomProject}
          onSaveProject={onSaveProject}
          commandSuggestion={commandSuggestion}
          onAcceptCommandSuggestion={onAcceptCommandSuggestion}
          onDismissCommandSuggestion={onDismissCommandSuggestion}
          desktop={desktop}
          projectStatus={projectStatus}
          onPickRepo={onPickRepo}
          newProject={newProject}
          onRefreshRepo={onRefreshRepo}
          onUnbindRepo={onUnbindRepo}
          onSyncRepo={onSyncRepo}
          syncingRepo={syncingRepo}
          projectBranches={projectBranches}
          onLoadBranches={onLoadBranches}
          onSwitchBranch={onSwitchBranch}
          switchingBranch={switchingBranch}
          onOpenTab={(tab) => setActiveTab(tab)}
        />
      ) : null}

      {activeTab === "agent" ? (
        <AgentsTab
          sharedAgents={sharedAgents}
          ownSharedLabel={ownSharedLabel}
          onAskAgent={onAskAgent}
          agentRepoAccess={agentRepoAccess}
          onSetAgentRepoAccess={onSetAgentRepoAccess}
          hasSavedProject={hasSavedProject}
          desktop={desktop}
          crewId={crewId}
          channelId={channelId}
          repoVersion={projectStatus ? projectStatusSummary(projectStatus) : ""}
        />
      ) : null}

      {activeTab === "build" ? (
        <BuildTab
          crewId={crewId}
          channelId={channelId}
          roomProject={roomProject}
          hasSavedProject={hasSavedProject}
          projectStatus={projectStatus}
          onBuildPublish={onBuildPublish}
          buildingPublish={buildingPublish}
          buildPublishError={buildPublishError}
          buildLog={buildLog}
          commandSuggestions={commandSuggestions}
          desktop={desktop}
          onRefreshRepo={onRefreshRepo}
        />
      ) : null}

      {activeTab === "preview" ? (
        <PreviewTab
          previewUrl={previewUrl}
          topic={topic}
          head={head}
          onSavePreview={onSavePreview}
          hotTabs={hotTabs}
          activeHotTab={activeHotTab}
          onSelectHotTab={onSelectHotTab}
          onToggleFollowHot={onToggleFollowHot}
          onHotPillClick={onHotPillClick}
          onReloadHotTab={onReloadHotTab}
          hotloadStatus={hotloadStatus}
          hotloadBusy={hotloadBusy}
          hotloadError={hotloadError}
          hotDetectedBuildId={hotDetectedBuildId}
          onHotloadPublish={onHotloadPublish}
          onHotloadStop={onHotloadStop}
          hotloadUnavailable={hotloadUnavailable}
        />
      ) : null}
    </section>
  );
}
