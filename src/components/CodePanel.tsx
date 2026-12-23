import { useState } from "react";
import {
  validateLivePreviewHead,
  validateLivePreviewUrl,
  validateTopicSlug,
  type CrewLivePresence,
} from "../lib/livePreview";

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
import { shortBuildId } from "../lib/hotload";
import {
  validateRoomProjectDraft,
} from "../lib/roomProject";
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
  /** Owner-device AI repo tool access for this room. */
  agentRepoAccess?: { read: boolean; write: boolean };
  onSetAgentRepoAccess?: (next: { read: boolean; write: boolean }) => void;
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
  const [confirmSync, setConfirmSync] = useState(false);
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
  }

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
    onSaveProject?.(checked.value);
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

      {onSaveProject ? (
        <details className="codepanel__project">
          <summary>Build room project</summary>
          <form className="codepanel__form" onSubmit={handleSaveProject}>
            <label className="field">
              <span>Repo URL (this room only — any GitHub/Git repo)</span>
              <input
                type="text"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://github.com/owner/project"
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
            <button type="submit" className="btn btn--primary codepanel__save">
              Save project
            </button>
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
              device after you approve them here.
            </p>
          </form>
          {onSetAgentRepoAccess ? (
            <div className="codepanel__access">
              <span className="codepanel__repo-status">
                AI agents in this room (this device only):
              </span>
              <label>
                <input
                  type="checkbox"
                  checked={agentRepoAccess?.read ?? false}
                  onChange={(event) =>
                    onSetAgentRepoAccess({
                      read: event.target.checked,
                      write: event.target.checked
                        ? agentRepoAccess?.write ?? false
                        : false,
                    })
                  }
                />{" "}
                Let shared agents read this repo
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={agentRepoAccess?.write ?? false}
                  disabled={!(agentRepoAccess?.read ?? false)}
                  onChange={(event) =>
                    onSetAgentRepoAccess({
                      read: agentRepoAccess?.read ?? false,
                      write: event.target.checked,
                    })
                  }
                />{" "}
                Let agents write files + run the build command
              </label>
            </div>
          ) : null}
          {onBuildPublish ? (
            <div className="codepanel__hotrow">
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
          ) : null}
        </details>
      ) : null}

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
              New build detected ({shortBuildId(hotDetectedBuildId)}) ·{" "}
              @{topic || "—"}
            </span>
          ) : (
            <span className="codepanel__repo-status">
              This device serves its local build copy for @{topic || "—"} —
              peers open their own synced replica, verified by build hash.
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
    </section>
  );
}
