import { useState } from "react";
import {
  validateLivePreviewHead,
  validateLivePreviewUrl,
  validateTopicSlug,
  type CrewLivePresence,
} from "../lib/livePreview";

import type { ProjectBranch, ProjectStatus } from "../lib/desktop";
import {
  projectStatusSummary,
  suggestBranchForTopic,
} from "../lib/projectBind";

type Props = {
  previewUrl: string;
  topic: string;
  head: string;
  presence: CrewLivePresence[];
  selfName: string;
  /** Bound local repo status (desktop only); omit handlers to hide row. */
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
    chainStep?: { agent: string; prompt: string },
  ) => void;
  /**
   * Persist preview settings from the in-panel form. Return an error
   * string to show it in the form, or null/void on success.
   */
  onSavePreview: (url: string, topic: string, head: string) => string | null | void;
  /** Show/hide the offscreen VDO stage (a peer's shared screen) here. */
  watchShared?: boolean;
  onToggleWatchShared?: () => void;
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
                  }
                : undefined,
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

      {previewUrl ? (
        // Sandbox WITHOUT allow-same-origin: allow-scripts +
        // allow-same-origin together let a framed page reach into its
        // own origin and strip the sandbox, so the preview runs with
        // an opaque origin instead. allow-forms/allow-popups cover
        // dev-server HMR/auth popups; top-navigation stays forbidden
        // so the frame cannot hijack the app. Trade-off: the preview
        // gets no ambient cookies/localStorage origin.
        <iframe
          className="codepanel__frame"
          title="Live preview"
          src={previewUrl}
          sandbox="allow-scripts allow-forms allow-popups"
          referrerPolicy="no-referrer"
        />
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
