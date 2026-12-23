import { useEffect, useRef, useState } from "react";
import {
  validateLivePreviewHead,
  validateLivePreviewUrl,
  validateTopicSlug,
  type CrewLivePresence,
} from "../lib/livePreview";
import { encodeCrewInvite, loadCrews } from "../lib/crews";

import type {
  CrewDesktop,
  ProjectBranch,
  ProjectStatus,
} from "../lib/desktop";
import {
  projectStatusSummary,
  suggestBranchForTopic,
} from "../lib/projectBind";
import type { RoomProject } from "../config";
import type { RoomCommandSuggestions } from "../lib/roomCatalog";
import { shortBuildId } from "../lib/hotload";
import {
  validateRoomProjectDraft,
} from "../lib/roomProject";
import { externalRepoLink, repoHostInfo } from "../lib/repoHost";
import { LandingPanel } from "./LandingPanel";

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

type Props = {
  previewUrl: string;
  topic: string;
  head: string;
  presence: CrewLivePresence[];
  selfName: string;
  /** Bound local repo status (desktop only); omit handlers to hide row. */
  crewId?: string;
  /** Active channel id (per-room repo bindings / landing gate). */
  channelId?: string;
  /** Shared per-room build project config (repo/build/verify). */
  roomProject?: RoomProject;
  onSaveProject?: (project: RoomProject) => void;
  /** Peer command suggestions (never applied until explicitly accepted). */
  commandSuggestion?: RoomCommandSuggestions | null;
  onAcceptCommandSuggestion?: (
    field: "buildCommand" | "verifyCommand",
    command: string,
  ) => void;
  onDismissCommandSuggestion?: (
    field: "buildCommand" | "verifyCommand",
    command: string,
  ) => void;
  /** Owner-device AI repo tool access for this room. */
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
  /** Run the room's build command and publish the output dir via hotload. */
  onBuildPublish?: () => void;
  buildingPublish?: boolean;
  buildPublishError?: string | null;
  desktop?: CrewDesktop | null;
  projectStatus?: ProjectStatus | null;
  onPickRepo?: () => void;
  onRefreshRepo?: () => void;
  onUnbindRepo?: () => void;
  /** P2 sync (desktop only): fetch + ff/rebase this device's clone. */
  onSyncRepo?: () => void;
  syncingRepo?: boolean;
  /** Local branches of the bound repo (null = not loaded yet). */
  projectBranches?: ProjectBranch[] | null;
  onLoadBranches?: () => void;
  onSwitchBranch?: (name: string) => void;
  switchingBranch?: string | null;
  /** Shared agents announced in this room (owner-enabled group share). */
  sharedAgents?: Array<{ agent: string; owner: string }>;
  /** This device's shared agent label, when sharing is enabled. */
  ownSharedLabel?: string | null;
  onAskAgent?: (
    agent: string,
    prompt: string,
    chainStep?: { agent: string; prompt: string; targetOwner?: string },
    targetOwner?: string,
  ) => void;
  /**
   * Persist preview settings from the in-panel form. Return an error
   * string to show it in the form, or null/void on success.
   */
  onSavePreview: (url: string, topic: string, head: string) => string | null | void;
  /** Show/hide the offscreen VDO stage (a peer's shared screen) here. */
  watchShared?: boolean;
  onToggleWatchShared?: () => void;
  /** Hotload tabs (desktop). Omit for the plain dev-server-only panel. */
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
  /** A settled local change was detected while not publishing. */
  hotDetectedBuildId?: string | null;
  onHotloadPublish?: () => void;
  onHotloadPick?: () => void;
  onHotloadStop?: () => void;
  /** Browser build: render the inert desktop-only line. */
  hotloadUnavailable?: boolean;
};

function formatHead(head: string): string {
  if (!head) return "no head";
  return head.length > 12 ? `${head.slice(0, 12)}…` : head;
}

const MAIN_TABS = [
  { id: "project", label: "Project" },
  { id: "build", label: "Build" },
  { id: "agent", label: "Agent" },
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

const PROJECT_JOIN_SKIP_KEY = "crew.projectJoinSkip.v1";
const PROJECT_JOIN_SKIP_MAX_KEYS = 200;

/** Per-device opt-out map (`${crewId}:${channelId}` -> true); fails soft. */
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


/**
 * Presentational live-preview panel for `code` channels. Embeds the
 * user's own dev-server URL in a sandboxed iframe and lists peers'
 * live presence chips. It never fetches, spawns processes, or reads
 * files — the preview server is entirely the user's to run.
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
  commandSuggestion,
  onAcceptCommandSuggestion,
  onDismissCommandSuggestion,
  agentRepoAccess,
  onSetAgentRepoAccess,
  onBuildPublish,
  buildingPublish,
  buildPublishError,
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
  onHotloadPick,
  onHotloadStop,
  hotloadUnavailable,
}: Props) {
  const joinKey = crewId && channelId ? `${crewId}:${channelId}` : "";
  const [confirmSync, setConfirmSync] = useState(false);
  const [activeTab, setActiveTab] = useState<MainTab>(() =>
    hasRoomProjectConfig(roomProject) ? "preview" : "project",
  );
  const [editingProject, setEditingProject] = useState(
    () => !hasRoomProjectConfig(roomProject),
  );
  const [askAgentKey, setAskAgentKey] = useState("");
  const [askPrompt, setAskPrompt] = useState("");
  const [thenAgentKey, setThenAgentKey] = useState("");
  const [thenPrompt, setThenPrompt] = useState(
    "Review the previous answer and improve it where needed:",
  );
  const agentByKey = (key: string) =>
    sharedAgents?.find((s) => `${s.owner}:${s.agent}` === key);
  const selectedAgent =
    agentByKey(askAgentKey) ?? sharedAgents?.[0] ?? null;
  const selectedThenAgent = agentByKey(thenAgentKey) ?? null;
  const [showBranches, setShowBranches] = useState(false);
  const suggestedBranch =
    projectBranches && topic
      ? suggestBranchForTopic(topic, projectBranches)
      : null;
  const [urlDraft, setUrlDraft] = useState(previewUrl);
  const [topicDraft, setTopicDraft] = useState(topic);
  const [headDraft, setHeadDraft] = useState(head);
  const [error, setError] = useState<string | null>(null);
  const [projectDraft, setProjectDraft] = useState({
    repoUrl: roomProject?.repoUrl ?? "",
    defaultBranch: roomProject?.defaultBranch ?? "",
    buildCommand: roomProject?.buildCommand ?? "",
    outputDir: roomProject?.outputDir ?? "",
    verifyCommand: roomProject?.verifyCommand ?? "",
  });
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
    setProjectDraft({
      repoUrl: roomProject?.repoUrl ?? "",
      defaultBranch: roomProject?.defaultBranch ?? "",
      buildCommand: roomProject?.buildCommand ?? "",
      outputDir: roomProject?.outputDir ?? "",
      verifyCommand: roomProject?.verifyCommand ?? "",
    });
    setProjectSaved(false);
    setEditingProject(!hasRoomProjectConfig(roomProject));
    setCloneError(null);
    setInviteCopied(false);
  }

  const hasSavedProject = hasRoomProjectConfig(roomProject);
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
    setProjectError(null);
    setProjectSaved(true);
    setEditingProject(false);
    onSaveProject?.(checked.value);
  };

  const cancelProjectEdit = () => {
    setProjectDraft({
      repoUrl: roomProject?.repoUrl ?? "",
      defaultBranch: roomProject?.defaultBranch ?? "",
      buildCommand: roomProject?.buildCommand ?? "",
      outputDir: roomProject?.outputDir ?? "",
      verifyCommand: roomProject?.verifyCommand ?? "",
    });
    setProjectError(null);
    setProjectSaved(false);
    setEditingProject(false);
  };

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

  // Keep drafts in sync when saved settings change elsewhere (adjusting
  // state during render, per the React docs pattern for derived state).
  const [lastPreviewUrl, setLastPreviewUrl] = useState(previewUrl);
  const [lastTopic, setLastTopic] = useState(topic);
  const [lastHead, setLastHead] = useState(head);
  if (previewUrl !== lastPreviewUrl) {
    setLastPreviewUrl(previewUrl);
    setUrlDraft(previewUrl);
  }
  if (topic !== lastTopic) {
    setLastTopic(topic);
    setTopicDraft(topic);
  }
  if (head !== lastHead) {
    setLastHead(head);
    setHeadDraft(head);
  }

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault();
    const url = validateLivePreviewUrl(urlDraft);
    if (!url.ok) {
      setError(url.error);
      return;
    }
    const checkedTopic = validateTopicSlug(topicDraft);
    if (!checkedTopic.ok) {
      setError(checkedTopic.error);
      return;
    }
    const checkedHead = validateLivePreviewHead(headDraft);
    if (!checkedHead.ok) {
      setError(checkedHead.error);
      return;
    }
    const result = onSavePreview(url.value, checkedTopic.value, checkedHead.value);
    setError(typeof result === "string" ? result : null);
  };

  const someoneSharing = presence.some(
    (entry) => entry.sharing === true && entry.from !== selfName,
  );

  // Hotload tabs: active tab's frame URL. Hot tabs are served by THIS
  // device's loopback session; `?v=<displayed build>` (plus a manual
  // reload nonce) busts the document when the displayed snapshot moves.
  const activeHotTabView =
    hotTabs?.find((tab) => tab.id === activeHotTab) ?? hotTabs?.[0] ?? null;
  const frameUrl = !activeHotTabView
    ? previewUrl
    : activeHotTabView.kind === "dev"
      ? previewUrl
      : activeHotTabView.url
        ? `${activeHotTabView.url}?v=${activeHotTabView.displayBuildId ?? ""}${
            activeHotTabView.reloadNonce
              ? `&r=${activeHotTabView.reloadNonce}`
              : ""
          }`
        : "";

  return (
    <section className="codepanel">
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

      {onPickRepo ? (
        <div className="codepanel__repo">
          {projectStatus ? (
            <>
              <span className="codepanel__repo-status">
                Local repo: {projectStatusSummary(projectStatus)}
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
                    if (next) {
                      setActiveTab("project");
                      if (projectBranches === null) onLoadBranches();
                    }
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

      {activeTab === "project" ? (
        <div
          className="codepanel__panel"
          id="codepanel-panel-project"
          role="tabpanel"
          aria-labelledby="codepanel-tab-project"
        >
          {showJoinCard ? (
            <section className="codepanel__join" aria-label="Join this project">
              <div className="codepanel__join-head">
                <strong>Join this project</strong>
                <span className="codepanel__join-note">
                  Chat and audio work without a clone — clone or use an
                  existing folder to preview and build code on this device.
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
                  Private repo? Each crewmate needs repo access on this Git
                  host. CrewCrows never stores git credentials.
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
                    They join the crew, open this room, clone/bind the repo (or
                    skip for chat/audio), and need{" "}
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
                <form
                  className="codepanel__form codepanel__project-form"
                  onSubmit={handleSaveProject}
                >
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
                    >
                      Save project
                    </button>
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
                  Shared with the crew as room metadata. Commands only run on this
                  device after you approve them here.{" "}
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
      ) : null}

      {activeTab === "build" ? (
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
                      disabled={
                        buildingPublish ||
                        !roomProject?.outputDir ||
                        !projectStatus
                      }
                      onClick={onBuildPublish}
                    >
                      {buildingPublish ? "Building…" : "Build & publish"}
                    </button>
                    {buildPublishError ? (
                      <span className="codepanel__error" role="alert">
                        {buildPublishError}
                      </span>
                    ) : null}
                  </div>
                  {commandSuggestionRows.length > 0 ? (
                    <p className="codepanel__suggestion-note" role="status">
                      A peer suggested a different command. It is not applied —
                      review and accept it in the Project tab first.
                    </p>
                  ) : null}
              {!hasSavedProject ? (
                <p className="codepanel__hint">
                  No build config yet — set up the project in the Project tab
                  first.
                </p>
              ) : null}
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
          {onHotloadPublish ? (
            <div className="codepanel__hotrow">
              <span className="codepanel__hot-label">Hotload:</span>
              {hotloadStatus?.publishing ? (
                <span className="codepanel__repo-status">
                  {hotloadStatus.name} · build {shortBuildId(hotloadStatus.buildId)} ·{" "}
                  {hotloadStatus.fileCount} files · watching
                </span>
              ) : hotDetectedBuildId ? (
                <span className="codepanel__repo-status">
                  New build detected ({shortBuildId(hotDetectedBuildId)})
                  {topic ? ` · @${topic}` : ""}
                </span>
              ) : (
                <span className="codepanel__repo-status">
                  {topic
                    ? `This device serves its local build copy for @${topic} — peers open their own synced replica, verified by build hash.`
                    : "This device serves its local build copy for you — peers open their own synced replica, verified by build hash."}
                </span>
              )}
              {hotloadStatus?.publishing ? (
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={onHotloadStop}
                >
                  Stop publishing
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={hotloadBusy}
                    onClick={onHotloadPublish}
                  >
                    {hotloadBusy
                      ? "Starting…"
                      : hotDetectedBuildId
                        ? "Hotload new build"
                        : "Hotload this build"}
                  </button>
                  {onHotloadPick ? (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      disabled={hotloadBusy}
                      onClick={onHotloadPick}
                    >
                      Pick folder…
                    </button>
                  ) : null}
                </>
              )}
              {hotloadError ? (
                <span className="codepanel__error" role="alert">
                  {hotloadError}
                </span>
              ) : null}
            </div>
          ) : hotloadUnavailable ? (
            <div className="codepanel__hotrow">
              <span className="codepanel__repo-status">
                Hotload needs the desktop app.
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {activeTab === "agent" ? (
        <div
          className="codepanel__panel"
          id="codepanel-panel-agent"
          role="tabpanel"
          aria-labelledby="codepanel-tab-agent"
        >
        {onAskAgent ? (
          <form
            className="codepanel__ask"
            onSubmit={(event) => {
              event.preventDefault();
              if (!selectedAgent || !askPrompt.trim()) return;
              onAskAgent(
                selectedAgent.agent,
                askPrompt.trim(),
                selectedThenAgent
                  ? {
                      agent: selectedThenAgent.agent,
                      prompt:
                        thenPrompt.trim() ||
                        "Review the previous answer and improve it where needed:",
                      ...(selectedThenAgent.owner
                        ? { targetOwner: selectedThenAgent.owner }
                        : {}),
                    }
                  : undefined,
                selectedAgent.owner,
              );
              setAskPrompt("");
            }}
          >
            <div className="codepanel__ask-head">
              <strong>Ask a shared agent</strong>
              {ownSharedLabel ? (
                <span>· yours: {ownSharedLabel}</span>
              ) : null}
            </div>
            <label className="field">
              <span>Agent</span>
              <select
                value={
                  selectedAgent
                    ? `${selectedAgent.owner}:${selectedAgent.agent}`
                    : ""
                }
                onChange={(event) => setAskAgentKey(event.target.value)}
                aria-label="Shared agent"
                disabled={!sharedAgents || sharedAgents.length === 0}
              >
                {(!sharedAgents || sharedAgents.length === 0) && (
                  <option value="">No shared agents in this room yet</option>
                )}
                {sharedAgents?.map((s) => (
                  <option key={`${s.owner}:${s.agent}`} value={`${s.owner}:${s.agent}`}>
                    {s.agent} (via {s.owner})
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Job prompt</span>
              <textarea
                rows={3}
                value={askPrompt}
                onChange={(event) => setAskPrompt(event.target.value)}
                placeholder="Ask it to review, explain, draft, debug…"
                aria-label="Agent job prompt"
              />
            </label>
            <label className="field">
              <span>Then ask (optional, agent-to-agent)</span>
              <select
                value={thenAgentKey}
                onChange={(event) => setThenAgentKey(event.target.value)}
                aria-label="Then ask another agent"
              >
                <option value="">— no follow-up —</option>
                {sharedAgents?.map((s) => (
                  <option key={`then:${s.owner}:${s.agent}`} value={`${s.owner}:${s.agent}`}>
                    {s.agent} (via {s.owner})
                  </option>
                ))}
              </select>
            </label>
            {selectedThenAgent ? (
              <label className="field">
                <span>Follow-up prompt</span>
                <input
                  type="text"
                  value={thenPrompt}
                  onChange={(event) => setThenPrompt(event.target.value)}
                  aria-label="Follow-up prompt for the second agent"
                />
              </label>
            ) : null}
            <div className="room-create__row">
              <button
                type="submit"
                className="btn btn--primary room-create__btn"
                disabled={!selectedAgent || !askPrompt.trim()}
              >
                Ask agent
              </button>
            </div>
            <p className="codepanel__repo-status">
              Runs on the agent owner’s device; prompts and answers are
              visible in this channel.
            </p>
          </form>
        ) : null}
          {onSetAgentRepoAccess ? (
            <div className="codepanel__access">
              <span className="codepanel__repo-status">
                AI agents in this room (this device only):
              </span>
              <label>
                <input
                  type="checkbox"
                  checked={agentRepoAccess?.read ?? false}
                  onChange={(event) => {
                    const read = event.target.checked;
                    onSetAgentRepoAccess({
                      read,
                      write: read ? agentRepoAccess?.write ?? false : false,
                      allowRemoteWrite: read
                        ? agentRepoAccess?.allowRemoteWrite ?? false
                        : false,
                    });
                  }}
                />{" "}
                Let shared agents read this repo
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={agentRepoAccess?.write ?? false}
                  disabled={!(agentRepoAccess?.read ?? false)}
                  onChange={(event) => {
                    const write = event.target.checked;
                    onSetAgentRepoAccess({
                      read: agentRepoAccess?.read ?? false,
                      write,
                      allowRemoteWrite: write
                        ? agentRepoAccess?.allowRemoteWrite ?? false
                        : false,
                    });
                  }}
                />{" "}
                Let agents write files + run the build command (your own
                jobs)
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={agentRepoAccess?.allowRemoteWrite ?? false}
                  disabled={
                    !(agentRepoAccess?.read ?? false) ||
                    !(agentRepoAccess?.write ?? false)
                  }
                  onChange={(event) =>
                    onSetAgentRepoAccess({
                      read: agentRepoAccess?.read ?? false,
                      write: agentRepoAccess?.write ?? false,
                      allowRemoteWrite: event.target.checked,
                    })
                  }
                />{" "}
                Also let remote room members use write/build tools
                (unsandboxed — only in rooms where you trust everyone as much
                as yourself)
              </label>
            </div>
          ) : null}
          {onSetAgentRepoAccess && !hasSavedProject ? (
            <p className="codepanel__hint">
              No project repo configured yet — add one in the Project tab so
              agents know where to work.
            </p>
          ) : null}
          {!onAskAgent && !onSetAgentRepoAccess ? (
            <p className="codepanel__hint">
              No shared agents or repo access controls for this room yet.
            </p>
          ) : null}
        </div>
      ) : null}

      {activeTab === "preview" ? (
        <div
          className="codepanel__panel"
          id="codepanel-panel-preview"
          role="tabpanel"
          aria-labelledby="codepanel-tab-preview"
        >
      {hotTabs && hotTabs.length > 0 ? (
        <div className="codepanel__tabs" role="tablist" aria-label="Preview tabs">
          {hotTabs.map((tab) => (
            <span key={tab.id} className="codepanel__tab-wrap">
              <button
                type="button"
                role="tab"
                aria-selected={tab.id === activeHotTabView?.id}
                className={`btn btn--ghost codepanel__tab${
                  tab.id === activeHotTabView?.id ? " codepanel__tab--active" : ""
                }${tab.gone ? " codepanel__tab--gone" : ""}`}
                onClick={() => onSelectHotTab?.(tab.id)}
              >
                {tab.label}
                {tab.stateLabel ? ` · ${tab.stateLabel}` : ""}
                {tab.viewingNames && tab.viewingNames.length > 0
                  ? ` · viewing: ${tab.viewingNames.join(", ")}`
                  : ""}
              </button>
              {tab.pill ? (
                <button
                  type="button"
                  className="btn btn--primary codepanel__hotpill"
                  onClick={() => onHotPillClick?.(tab.id)}
                  title="Load the latest verified build on this device"
                >
                  ↑ {tab.pill}
                </button>
              ) : null}
              {tab.kind === "foreign" && !tab.gone ? (
                <button
                  type="button"
                  className="btn btn--ghost codepanel__follow"
                  aria-pressed={tab.following ?? false}
                  onClick={() => onToggleFollowHot?.(tab.id)}
                >
                  {tab.following ? "Following" : "Follow"}
                </button>
              ) : null}
            </span>
          ))}
          {activeHotTabView && activeHotTabView.kind !== "dev" ? (
            <button
              type="button"
              className="btn btn--ghost codepanel__reload"
              disabled={!frameUrl}
              onClick={() => onReloadHotTab?.(activeHotTabView.id)}
            >
              Reload
            </button>
          ) : null}
        </div>
      ) : null}

      {frameUrl ? (
        // Sandbox WITHOUT allow-same-origin: allow-scripts +
        // allow-same-origin together let a framed page reach into its
        // own origin and strip the sandbox, so the preview runs with
        // an opaque origin instead. allow-forms/allow-popups cover
        // dev-server HMR/auth popups; top-navigation stays forbidden
        // so the frame cannot hijack the app. Trade-off: the preview
        // gets no ambient cookies/localStorage origin. Hotload tabs
        // get the stricter allow-scripts-only sandbox.
        <iframe
          className="codepanel__frame"
          title={activeHotTabView?.label ?? "Live preview"}
          src={frameUrl}
          sandbox={
            activeHotTabView && activeHotTabView.kind !== "dev"
              ? "allow-scripts"
              : "allow-scripts allow-forms allow-popups"
          }
          referrerPolicy="no-referrer"
        />
      ) : activeHotTabView && activeHotTabView.kind === "foreign" ? (
        <div className="codepanel__empty">
          <h2>{activeHotTabView.gone ? "Stopped" : "Sync needed"}</h2>
          <p>
            {activeHotTabView.gone
              ? "This build is no longer being hotloaded."
              : "Your local copy doesn't match this build yet (verified by content hash). Sync your clone with the repo Sync button — this device only ever shows its own verified replica, never the builder's bytes."}
          </p>
        </div>
      ) : (
        <div className="codepanel__empty">
          <h2>No live preview yet</h2>
          <p>
            Paste your dev-server URL below (your Ship, Vite, or other
            preview server) to embed it here. Crew never starts or
            contacts it for you — run it yourself, then point this
            panel at it.
          </p>
        </div>
      )}
      {activeHotTabView && activeHotTabView.kind !== "dev" ? (
        <p className="codepanel__hotnote">
          Reloads lose in-artifact state (sandboxed preview). Assets 404?
          Rebuild with relative base (vite --base=./).
        </p>
      ) : null}
      <form className="codepanel__form" onSubmit={handleSave}>
        <label className="field">
          <span>Preview URL</span>
          <input
            id="codepanel-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="http://localhost:5173"
            value={urlDraft}
            onChange={(event) => setUrlDraft(event.target.value)}
          />
        </label>
        <label className="field">
          <span>Topic</span>
          <input
            id="codepanel-topic"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="my/topic"
            value={topicDraft}
            onChange={(event) => setTopicDraft(event.target.value)}
          />
        </label>
        <label className="field">
          <span>Head</span>
          <input
            id="codepanel-head"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="abc1234 or branch (optional)"
            value={headDraft}
            onChange={(event) => setHeadDraft(event.target.value)}
          />
        </label>
        <button
          type="submit"
          className="btn btn--primary codepanel__save"
        >
          Save
        </button>
        {error ? (
          <p className="codepanel__error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
        </div>
      ) : null}
    </section>
  );
}
